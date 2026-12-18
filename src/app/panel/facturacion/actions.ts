"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";

/**
 * Acciones del dueño para facturación electrónica y comprobantes. TODA regla vive en la base (migración 243): aquí solo se
 * autentica, se llama la función y se traducen los errores a mensajes claros. Nada llega del navegador como decisión de permiso.
 */
type Resultado<T = undefined> = ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: string };

const MENSAJES: Record<string, string> = {
  NO_AUTENTICADO: "Inicia sesión para continuar.",
  NO_AUTORIZADO: "No tienes permiso para esta operación.",
  COMPROBANTE_INTERNO_NO_PERMITIDO: "Para esta venta debes emitir factura electrónica: tu negocio está obligado, siempre emite factura o aún no se ha determinado la obligación.",
  YA_TIENE_COMPROBANTE_INTERNO: "Esta venta ya tiene un comprobante interno. No se convierte en factura de forma automática.",
  FACTURA_NO_DISPONIBLE: "La facturación electrónica no está activa para este negocio todavía.",
  COMPRADOR_NUMERO: "Revisa el número de documento del cliente.",
  COMPRADOR_CORREO: "Revisa el correo del cliente.",
  COMPRADOR_DV: "El NIT necesita su dígito de verificación.",
  COMPRADOR_NOMBRE: "Escribe el nombre o razón social del cliente.",
  NIT_INVALIDO: "El NIT no es válido.",
  OBLIGACION_FUENTE_REQUERIDA: "Indica de dónde proviene la determinación de la obligación (concepto del contador, RUT, etc.).",
  ADICIONAL_YA_ACTIVO: "El adicional ya está activo.",
  DOCUMENTO_NO_ENCONTRADO: "No encontramos ese documento.",
};
const traducir = (m: string) => MENSAJES[m] ?? (/^[A-Z0-9_]+$/.test(m) ? `No se pudo completar (${m}).` : "No se pudo completar la operación. Intenta de nuevo.");

async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<Resultado<T>> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: MENSAJES.NO_AUTENTICADO };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc(nombre, args);
  if (error) return { ok: false, error: traducir(String(error.message ?? "").trim()) };
  return { ok: true, data: data as T } as Resultado<T>;
}

export interface OpcionesDocumento {
  modulo_activo: boolean;
  primera_vez: boolean;
  obligacion: string;
  factura: { permitida: boolean; motivo?: string };
  interno: { permitida: boolean; motivo?: string };
  estado_documental?: string | null;
}
export interface CompradorFactura { tipo_documento: string; numero: string; dv?: string; razon_social: string; email: string; telefono?: string; direccion?: string; ciudad?: string }
export interface DocumentoFiscal { id: string; tipo: string; estado: string; numero_interno: number | null; prefijo: string | null; consecutivo: number | null; cufe: string | null; motivo_rechazo: string | null; totales: { total?: number }; comprador: { razon_social?: string } | null; created_at: string; reserva_id: string }

export async function obtenerOpcionesDocumento(reservaId: string) { return rpc<OpcionesDocumento>("fe_opciones_documento", { p_reserva_id: reservaId }); }
export async function obtenerClienteParaFactura(reservaId: string) { return rpc<{ origen: string; comprador: Partial<CompradorFactura> | null }>("fe_cliente_para_factura", { p_reserva_id: reservaId }); }
export const generarComprobanteInterno = async (reservaId: string): Promise<Resultado<DocumentoFiscal>> => {
  const r = await rpc<DocumentoFiscal>("fe_generar_comprobante_interno", { p_reserva_id: reservaId });
  if (r.ok) revalidatePath("/panel/facturacion");
  return r;
};
export async function prepararFactura(reservaId: string, comprador: CompradorFactura, guardarCliente: boolean) {
  return rpc<DocumentoFiscal>("fe_preparar_factura", { p_reserva_id: reservaId, p_comprador: comprador, p_guardar_cliente: guardarCliente });
}
export const confirmarEmision = async (documentoId: string): Promise<Resultado<DocumentoFiscal>> => {
  const r = await rpc<DocumentoFiscal>("fe_confirmar_emision", { p_documento_id: documentoId });
  if (r.ok) {
    revalidatePath("/panel/facturacion");
    // La factura sale a KIAI de inmediato, sin esperar al cron; si falla, el cron la retoma (el ciclo es idempotente).
    after(async () => { const { ejecutarCicloFE } = await import("@/lib/fe/ciclo"); await ejecutarCicloFE().catch(() => undefined); });
  }
  return r;
};
export const guardarPerfilTributario = async (negocioId: string, datos: Record<string, unknown>) => {
  const r = await rpc<{ estado_habilitacion: string }>("fe_perfil_guardar", { p_negocio_id: negocioId, p_datos: datos });
  if (r.ok) revalidatePath("/panel/facturacion");
  return r;
};
/** Solo SOLICITA el adicional: queda «pendiente de pago». Se activa únicamente cuando el pago se confirma en el servidor. */
export const solicitarAdicionalFacturacion = async (negocioId: string) => {
  const r = await rpc<{ estado: string }>("fe_adicional_solicitar", { p_negocio_id: negocioId });
  if (r.ok) revalidatePath("/panel/facturacion");
  return r;
};
export const cancelarAdicionalFacturacion = async (negocioId: string) => {
  const r = await rpc<{ estado: string }>("fe_adicional_cancelar", { p_negocio_id: negocioId });
  if (r.ok) revalidatePath("/panel/facturacion");
  return r;
};

export async function listarDocumentosFiscales(busqueda?: string): Promise<Resultado<DocumentoFiscal[]>> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: MENSAJES.NO_AUTENTICADO };
  // RLS limita a los negocios que el usuario gestiona. La búsqueda se sanea: solo letras, números y guiones.
  const q = (busqueda ?? "").trim().replace(/[^\p{L}\p{N}\- ]/gu, "").slice(0, 60);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let consulta = (supabase as any).from("fe_documento").select("id,tipo,estado,numero_interno,prefijo,consecutivo,cufe,motivo_rechazo,totales,comprador,created_at,reserva_id").order("created_at", { ascending: false }).limit(100);
  if (q) {
    const num = /^\d+$/.test(q) ? Number(q) : null;
    consulta = consulta.or([`cufe.ilike.${q}%`, `comprador->>razon_social.ilike.%${q}%`, ...(num !== null ? [`numero_interno.eq.${num}`, `consecutivo.eq.${num}`] : [])].join(","));
  }
  const { data, error } = await consulta;
  if (error) return { ok: false, error: "No se pudo cargar el historial." };
  return { ok: true, data: (data ?? []) as DocumentoFiscal[] };
}
