"use server";

import { requireSuperSU } from "@/lib/auth/require-supersu";
import { BUCKET_FISCAL, nombreDescarga } from "@/lib/facturacion/archivos";
import { ejecutarFacturacion } from "@/lib/facturacion/ejecutar";
import { adminFiscal } from "@/lib/facturacion/repositorio";
import { limitar } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

/** Consola global: cada acción exige SuperSU en servidor y la base lo vuelve a comprobar (`is_supersu()` dentro de cada función). */
export type ResultadoAdmin = { ok: true; mensaje: string } | { ok: false; error: string };

type Rpc = { rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }> };

const MENSAJES: Record<string, string> = {
  NO_AUTORIZADO: "No autorizado.",
  MOTIVO_REQUERIDO: "Escribe un motivo de al menos 10 caracteres.",
  ESTADO_NO_REINTENTABLE: "Ese documento no admite reintento en su estado actual.",
  DIGITO_VERIFICACION_INVALIDO: "El dígito de verificación no corresponde al NIT.",
  REEMBOLSO_EXCEDE_EL_COBRO: "El reintegro supera lo cobrado.",
  SOLO_PARA_COBROS_POR_TRANSFERENCIA: "Los reintegros por pasarela se gestionan en la pasarela. Aquí solo transferencias, o un contracargo ya resuelto como «gestionar nota crédito».",
  concepto_aprobado_completo: "Para aprobar faltan datos: tratamiento, momento, quién aprueba, evidencia y vigencia (y tarifa si es gravado).",
  ENVIO_EN_CURSO: "El envío ya está en curso.",
  SIN_CANAL_DE_REENVIO: "No hay canal de reenvío: BILLING_CORREO no es «resend».",
  NUMERACION_YA_USADA: "Ese rango incluye números ya usados con ese prefijo.",
  ESPERA_ANTES_DE_REENVIAR: "Espera 10 minutos para reenviar.",
  IDENTIFICADOR_INVALIDO: "Identificador inválido.",
  ESTADO_NO_VINCULABLE: "Solo se vincula un documento ya transmitido y en revisión manual.",
  IDENTIFICADOR_YA_USADO: "Ese identificador ya pertenece a otro documento.",
  REFERENCIA_YA_REGISTRADA: "Esa referencia de reintegro ya está registrada para ese cobro.",
  RESOLUCION_CON_DOCUMENTOS: "Esa resolución ya tiene documentos: no se puede modificar.",
  ESTADO_NO_DESCARTABLE: "Solo aplica a un documento en revisión porque no consta que el consecutivo sea propio.",
  ES_EL_DOCUMENTO_PROPIO: "Ese identificador es el del documento propio.",
  YA_TIENE_IDENTIFICADOR_DEL_PROVEEDOR: "El proveedor ya devolvió un identificador de este envío: hay que revisarlo con él, no abandonarlo.",
  YA_HAY_REINTEGRO_MANUAL: "Ese cobro de pasarela ya tiene un reintegro registrado a mano.",
  DOCUMENTO_SIN_NUMERO: "El documento no tiene número asignado.",
  ESTADO_NO_LIBERABLE: "En su estado actual no se puede liberar el número.",
  DOCUMENTO_PUEDE_EXISTIR_EN_PROVEEDOR: "No consta que ese número esté sin documento en el proveedor. Reintenta primero para consultarlo.",
  RESOLUCION_AUN_VIGENTE: "La resolución del número sigue activa y vigente: basta con reintentar.",
  pago_id_transaccion_pasarela_key: "Esa referencia de transferencia ya fue registrada.",
};
const traducir = (m: string) => MENSAJES[Object.keys(MENSAJES).find((k) => m.includes(k)) ?? ""] ?? m.slice(0, 200);

async function llamar(rpc: string, args: object, exito: string): Promise<ResultadoAdmin> {
  const { userId } = await requireSuperSU();
  if (!(await limitar("admin-fiscal", userId, 60, 600)).ok) return { ok: false, error: "Demasiadas acciones seguidas. Espera unos minutos." };
  const supabase = (await createClient()) as unknown as Rpc;
  const { error } = await supabase.rpc(rpc, args);
  if (error) return { ok: false, error: traducir(error.message) };
  revalidatePath("/admin/facturacion");
  return { ok: true, mensaje: exito };
}

const texto = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const uuid = z.uuid();

export async function accionFiscal(formulario: FormData): Promise<ResultadoAdmin> {
  await requireSuperSU();
  const accion = texto(formulario, "accion");
  const motivo = texto(formulario, "motivo");
  const campos = Object.fromEntries([...formulario.entries()].filter(([k]) => !["accion", "motivo", "id"].includes(k)).map(([k, v]) => [k, String(v)]));
  const id = texto(formulario, "id");
  switch (accion) {
    case "reintentar":
      return uuid.safeParse(id).success ? llamar("fiscal_admin_reintentar", { p_id: id, p_motivo: motivo }, "Reintento programado.") : { ok: false, error: "Documento inválido." };
    case "liberar":
      return uuid.safeParse(id).success ? llamar("fiscal_admin_liberar_numero", { p_id: id, p_motivo: motivo }, "Número liberado; el documento tomará uno de la resolución activa.") : { ok: false, error: "Documento inválido." };
    case "vincular":
      return uuid.safeParse(id).success ? llamar("fiscal_admin_vincular_documento", { p_id: id, p_ref: campos.referencia, p_motivo: motivo }, "Vinculado; se consultará al proveedor.") : { ok: false, error: "Documento inválido." };
    case "descartar":
      return uuid.safeParse(id).success ? llamar("fiscal_admin_descartar_consecutivo", { p_id: id, p_ref_ajeno: campos.referencia, p_motivo: motivo }, "Consecutivo descartado; la factura tomará otro número.") : { ok: false, error: "Documento inválido." };
    case "reenviar":
      return uuid.safeParse(id).success ? llamar("fiscal_reenviar_correo", { p_id: id }, "Reenvío programado. No se vuelve a emitir.") : { ok: false, error: "Documento inválido." };
    case "reanudar":
      return llamar("fiscal_admin_reanudar", { p_motivo: motivo }, "Cola reanudada.");
    case "control":
      return llamar("fiscal_admin_control", { p_exigir_perfil: campos.exigir_perfil === "si", p_pausar: campos.pausar === "si", p_motivo: motivo }, "Ajustes guardados.");
    case "emisor":
      return llamar("fiscal_admin_emisor", { p: { ...campos, rut_verificado: campos.rut_verificado === "on" }, p_motivo: motivo }, "Emisor guardado.");
    case "resolucion":
      return llamar("fiscal_admin_resolucion", { p: campos, p_motivo: motivo }, "Resolución guardada.");
    case "concepto":
      return llamar(
        "fiscal_admin_concepto",
        { p_codigo: campos.codigo, p: { ...campos, aprobado: campos.aprobado === "on", precio_incluye_iva: campos.precio_incluye_iva === "on" }, p_motivo: motivo },
        "Concepto guardado.",
      );
    case "medio":
      return llamar("fiscal_admin_medio_pago", { p_tipo: campos.tipo_pasarela, p_codigo_dian: campos.codigo_dian, p_aprobado_por: campos.aprobado_por, p_motivo: motivo }, "Medio de pago guardado.");
    case "reembolso":
      return llamar("fiscal_admin_confirmar_reembolso", { p_pago_id: campos.pago_id, p_monto: Number(campos.monto), p_referencia: campos.referencia, p_motivo: motivo }, "Reintegro registrado; la nota crédito queda en cola.");
    case "transferencia":
      return llamar(
        "fiscal_admin_registrar_transferencia",
        { p_negocio_id: campos.negocio_id, p_concepto: campos.concepto, p_monto: Number(campos.monto), p_referencia: campos.referencia, p_entorno: campos.entorno, p_motivo: motivo, p_plan: campos.plan || null, p_ciclo: campos.ciclo || null },
        "Transferencia registrada. No activa servicios: eso se hace en Negocios.",
      );
    case "revision":
      return llamar("pago_revision_resolver", { p_id: id, p_decision: campos.decision, p_motivo: motivo }, "Caso resuelto.");
    default:
      return { ok: false, error: "Acción desconocida." };
  }
}

export async function procesarColaAhora(): Promise<ResultadoAdmin> {
  const { userId } = await requireSuperSU();
  if (!(await limitar("admin-fiscal-worker", userId, 6, 600)).ok) return { ok: false, error: "Espera unos minutos antes de volver a procesar." };
  try {
    const r = await ejecutarFacturacion(10);
    revalidatePath("/admin/facturacion");
    return r.activa
      ? { ok: true, mensaje: `Procesados ${r.cola.tomados}: ${r.cola.validadas} validados, ${r.cola.rechazadas} rechazados, ${r.cola.pendientes} pendientes.` }
      : { ok: false, error: `Facturación inactiva: ${r.motivo}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "Error al procesar." };
  }
}

export async function descargarComoAdmin(documentoId: string, clase: "pdf" | "xml" | "adjunto"): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const { userId } = await requireSuperSU();
  if (!uuid.safeParse(documentoId).success || !["pdf", "xml", "adjunto"].includes(clase)) return { ok: false, error: "Solicitud inválida." };
  const admin = adminFiscal();
  const { data } = await (admin as unknown as {
    from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: Record<string, unknown> | null }> } } };
  }).from("documento_fiscal").select(`prefijo, numero, negocio_id, ${clase}_ruta`).eq("id", documentoId).maybeSingle();
  const ruta = data?.[`${clase}_ruta`];
  if (!data || typeof ruta !== "string") return { ok: false, error: "Archivo no disponible." };
  const firmada = await admin.storage.from(BUCKET_FISCAL).createSignedUrl(ruta, 60, { download: nombreDescarga({ prefijo: String(data.prefijo ?? ""), numero: Number(data.numero) }, clase) });
  if (!firmada.data) return { ok: false, error: "No se pudo firmar la descarga." };
  await admin.from("evento_auditoria").insert({ entidad_tipo: "facturacion", entidad_id: documentoId, accion: "FISCAL_DESCARGA", actor_tipo: "SUPERSU", actor_id: userId, negocio_id: String(data.negocio_id), payload_despues: { clase } });
  return { ok: true, url: firmada.data.signedUrl };
}
