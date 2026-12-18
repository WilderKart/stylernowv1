import type { ConfigKiai } from "./config";
import type { RespuestaEmision } from "./cliente";

export type EstadoResultado = "EN_VALIDACION" | "ACEPTADA" | "RECHAZADA" | "ERROR_TECNICO";

/**
 * Interpreta la respuesta de KIAI. REGLA CENTRAL: la respuesta inicial de KIAI NO es la aceptación de la DIAN.
 * Solo es ACEPTADA si (a) hay CUFE/CUDE y (b) el Estado de la validación está en la lista configurada de aceptados.
 * Solo es RECHAZADA si el Estado está en la lista de rechazados o el envío fue declarado inválido por KIAI.
 * Cualquier otra cosa queda EN_VALIDACION (se consulta de nuevo): nunca se asume éxito por la forma de la respuesta.
 */
export function interpretarRespuesta(r: RespuestaEmision, cfg: Pick<ConfigKiai, "estadosAceptados" | "estadosRechazados">):
  { estado: EstadoResultado; cufe: string | null; motivo: string | null; doceId: string | null; reintentarEn: number | null } {
  const estadoTxt = (r.Validaciones?.Estado ?? "").trim().toLowerCase();
  const cufe = r.Control?.CufeCude?.trim() || null;
  const doceId = r.Carga?.DoceId ?? null;
  const reintentarEn = typeof r.ReintentarEnSegundos === "number" ? r.ReintentarEnSegundos : null;
  const detalle = [r.Envio?.Mensaje, r.Validaciones?.Detalle].filter(Boolean).join(" · ").slice(0, 500) || null;

  if (estadoTxt && cfg.estadosRechazados.includes(estadoTxt)) return { estado: "RECHAZADA", cufe: null, motivo: detalle ?? "Rechazado en la validación", doceId, reintentarEn };
  if (r.Envio?.Valido === false) return { estado: "RECHAZADA", cufe: null, motivo: detalle ?? "KIAI declaró el envío inválido", doceId, reintentarEn };
  if (cufe && estadoTxt && cfg.estadosAceptados.includes(estadoTxt)) return { estado: "ACEPTADA", cufe, motivo: null, doceId, reintentarEn };
  return { estado: "EN_VALIDACION", cufe, motivo: detalle, doceId, reintentarEn };
}

interface Perfil { nit: string; dv: string | null; kiai_suscriptor_id: string | null; kiai_sede_id: string | null; prefijo: string | null; [k: string]: unknown }
interface Doc { id: string; clave_idempotencia: string; prefijo: string | null; consecutivo: number | null; comprador: Record<string, unknown> | null;
  lineas: Array<Record<string, unknown>>; totales: Record<string, unknown>; medios_pago: Array<Record<string, unknown>>; propina: number; created_at: string }

/**
 * Cuerpo para EmitirDocumento (DocumentoFactura). La documentación publica la ESTRUCTURA de primer nivel
 * (Solicitud + FacturaVenta{Cabecera, Comprador, Detalle, Totales, Pagos…}); los nombres internos de cada bloque, los códigos de
 * medio de pago DIAN y la representación de la propina se deben validar contra el set de pruebas (preguntas Q2, Q3, Q8).
 * El Suscriptor y la Sede son SIEMPRE los de la barbería emisora: nunca el NIT de TAWILSTACK.
 * La propina NO es parte de la base gravable de la venta: no se envía como ingreso.
 */
export function construirDocumento(doc: Doc, perfil: Perfil) {
  if (!perfil.kiai_suscriptor_id || !perfil.kiai_sede_id) throw new Error("PERFIL_SIN_SUSCRIPTOR_KIAI");
  if (doc.consecutivo == null) throw new Error("DOCUMENTO_SIN_CONSECUTIVO");
  return {
    Solicitud: { Nonce: doc.id, Suscriptor: perfil.kiai_suscriptor_id, ClaveIdempotencia: doc.clave_idempotencia, SedeId: perfil.kiai_sede_id },
    FacturaVenta: {
      Cabecera: { Prefijo: doc.prefijo, Consecutivo: doc.consecutivo, Fecha: doc.created_at, Moneda: "COP" },
      Comprador: doc.comprador,
      Detalle: doc.lineas.map((l, i) => ({ Linea: i + 1, Codigo: l.codigo, Descripcion: l.descripcion, Cantidad: l.cantidad, ValorUnitario: l.precio, ...(l.iva !== undefined ? { Iva: l.iva } : {}) })),
      Pagos: doc.medios_pago,
      Totales: doc.totales,
      Observaciones: "Documento generado desde StylerNow por cuenta de la barbería emisora.",
    },
  };
}
