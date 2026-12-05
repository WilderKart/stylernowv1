"use server";

import { BUCKET_FISCAL, nombreDescarga } from "@/lib/facturacion/archivos";
import { adminFiscal } from "@/lib/facturacion/repositorio";
import { limitar } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

/**
 * Facturación del NEGOCIO (comprador de StylerNow). Zero Trust: el negocio que llega del navegador no autoriza nada; cada lectura
 * pasa por RLS (solo el dueño) y cada escritura por una función de la base que vuelve a comprobarlo.
 */
export interface PerfilFiscal {
  tipo_persona: string;
  tipo_documento: string;
  numero: string;
  dv: string | null;
  razon_social: string;
  email_facturacion: string;
  direccion: string | null;
  ciudad_dane: string | null;
  responsabilidad: string | null;
  responsable_iva: boolean | null;
}

export interface FacturaNegocio {
  id: string;
  entorno: "SANDBOX" | "PRODUCCION";
  tipo: "FACTURA" | "NOTA_CREDITO";
  concepto: string;
  total: number;
  estado: string;
  prefijo: string | null;
  numero: number | null;
  cufe: string | null;
  correo_estado: string;
  created_at: string;
  validada_at: string | null;
  xml_at: string | null;
  pdf_at: string | null;
  adjunto_at: string | null;
}

type Resultado<T = undefined> = ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: string };

const MENSAJES: Record<string, string> = {
  NO_AUTORIZADO: "No tienes permiso sobre este negocio.",
  DIGITO_VERIFICACION_INVALIDO: "El dígito de verificación no corresponde al NIT.",
  PERSONA_JURIDICA_REQUIERE_NIT: "Una persona jurídica se identifica con NIT.",
  NUMERO_INVALIDO: "Revisa el número de identificación.",
  RAZON_SOCIAL_REQUERIDA: "Escribe el nombre o la razón social.",
  CORREO_INVALIDO: "Revisa el correo de facturación.",
  CIUDAD_DANE_INVALIDA: "El código DANE de la ciudad tiene 5 dígitos.",
  ESPERA_ANTES_DE_REENVIAR: "Acabamos de enviarlo. Espera 10 minutos para reenviar.",
  LIMITE_DE_REENVIOS: "Llegaste al límite de reenvíos de hoy.",
  ENVIO_EN_CURSO: "Ese envío ya está en curso.",
  DOCUMENTO_NO_VALIDADO: "El documento todavía no está validado.",
  SIN_CANAL_DE_REENVIO: "El reenvío no está disponible. Descarga el PDF o escríbenos a soporte.",
};
const traducir = (m: string) => MENSAJES[Object.keys(MENSAJES).find((k) => m.includes(k)) ?? ""] ?? "No se pudo completar. Intenta de nuevo.";

type Consulta = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (c: string, v: string) => {
        maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }>;
        order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: unknown; error: { message: string } | null }> };
      };
    };
  };
  rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }>;
};

async function sesion() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? { db: supabase as unknown as Consulta, userId: user.id } : null;
}

const id = z.uuid();

export async function obtenerFacturacionNegocio(negocioId: string): Promise<Resultado<{ perfil: PerfilFiscal | null; documentos: FacturaNegocio[] }>> {
  const s = await sesion();
  if (!s || !id.safeParse(negocioId).success) return { ok: false, error: "Inicia sesión de nuevo." };
  const [perfil, docs] = await Promise.all([
    s.db.from("perfil_fiscal_negocio").select("tipo_persona, tipo_documento, numero, dv, razon_social, email_facturacion, direccion, ciudad_dane, responsabilidad, responsable_iva").eq("negocio_id", negocioId).maybeSingle(),
    s.db.from("documento_fiscal").select("id, entorno, tipo, concepto, total, estado, prefijo, numero, cufe, correo_estado, created_at, validada_at, xml_at, pdf_at, adjunto_at").eq("negocio_id", negocioId).order("created_at", { ascending: false }).limit(50),
  ]);
  if (perfil.error || docs.error) return { ok: false, error: "La facturación electrónica aún no está disponible." };
  return { ok: true, data: { perfil: (perfil.data as PerfilFiscal | null) ?? null, documentos: ((docs.data as FacturaNegocio[] | null) ?? []).map((d) => ({ ...d, total: Number(d.total) })) } };
}

const esquemaPerfil = z.object({
  tipo_persona: z.enum(["NATURAL", "JURIDICA"]),
  tipo_documento: z.enum(["NIT", "CC", "CE", "PASAPORTE", "PPT"]),
  numero: z.string().trim().min(4).max(20),
  dv: z.string().trim().max(1),
  razon_social: z.string().trim().min(3).max(150),
  email_facturacion: z.email().max(150),
  direccion: z.string().trim().max(200),
  ciudad_dane: z.string().trim().max(5),
  responsabilidad: z.enum(["", "O-13", "O-15", "O-23", "O-47", "R-99-PN"]),
  responsable_iva: z.boolean(),
});
export type DatosPerfilFiscal = z.infer<typeof esquemaPerfil>;

export async function guardarPerfilFiscal(negocioId: string, datos: DatosPerfilFiscal): Promise<Resultado> {
  const s = await sesion();
  if (!s) return { ok: false, error: "Inicia sesión de nuevo." };
  const v = esquemaPerfil.safeParse(datos);
  if (!id.safeParse(negocioId).success || !v.success) return { ok: false, error: "Revisa los datos del formulario." };
  if (!(await limitar("perfil-fiscal", s.userId, 20, 3600)).ok) return { ok: false, error: "Demasiados intentos. Prueba más tarde." };
  const { error } = await s.db.rpc("perfil_fiscal_guardar", { p_negocio_id: negocioId, p: v.data });
  if (error) return { ok: false, error: traducir(error.message) };
  revalidatePath("/panel/suscripcion");
  return { ok: true };
}

/** URL firmada de 60 s. Primero se comprueba con la sesión (RLS) que el documento es de un negocio propio. */
export async function descargarDocumentoFiscal(documentoId: string, clase: "pdf" | "xml" | "adjunto"): Promise<Resultado<{ url: string }>> {
  const s = await sesion();
  if (!s || !id.safeParse(documentoId).success || !["pdf", "xml", "adjunto"].includes(clase)) return { ok: false, error: "Solicitud inválida." };
  if (!(await limitar("descarga-fiscal", s.userId, 60, 600)).ok) return { ok: false, error: "Demasiadas descargas. Prueba en unos minutos." };
  const propio = await s.db.from("documento_fiscal").select("id").eq("id", documentoId).maybeSingle();
  if (!propio.data) return { ok: false, error: "No encontramos ese documento." };
  const admin = adminFiscal();
  const { data } = await (admin as unknown as Consulta).from("documento_fiscal").select(`prefijo, numero, ${clase}_ruta`).eq("id", documentoId).maybeSingle();
  const fila = data as Record<string, string | number | null> | null;
  const ruta = fila?.[`${clase}_ruta`];
  if (!fila || typeof ruta !== "string") return { ok: false, error: "El archivo todavía no está disponible." };
  const firmada = await admin.storage.from(BUCKET_FISCAL).createSignedUrl(ruta, 60, { download: nombreDescarga({ prefijo: String(fila.prefijo ?? ""), numero: Number(fila.numero) }, clase) });
  return firmada.data ? { ok: true, data: { url: firmada.data.signedUrl } } : { ok: false, error: "No se pudo generar la descarga." };
}

export async function reenviarFacturaPorCorreo(documentoId: string): Promise<Resultado> {
  const s = await sesion();
  if (!s || !id.safeParse(documentoId).success) return { ok: false, error: "Solicitud inválida." };
  const { error } = await s.db.rpc("fiscal_reenviar_correo", { p_id: documentoId });
  if (error) return { ok: false, error: traducir(error.message) };
  revalidatePath("/panel/suscripcion");
  return { ok: true };
}
