/**
 * Estado visual ÚNICO de una reserva con pago directo. Combina el estado de la reserva y el del pago para que ninguna pantalla
 * (detalle de cita, mis reservas, agenda, panel de pagos, historial, notificaciones) muestre mensajes contradictorios como
 * «Falta pagar el anticipo» después de haber enviado el comprobante. Pura y sin dependencias: se prueba con vitest.
 */

import type { Clave } from "@/lib/i18n/diccionario";

export type EstadoVisualPago =
  | "PENDIENTE_PAGO"
  | "PAGO_PENDIENTE_CONFIRMACION"
  | "RESERVA_CONFIRMADA"
  | "PAGO_NO_CONFIRMADO"
  | "SOLICITUD_VENCIDA"
  | "REQUIERE_REVISION_MONTO";

export type TonoEstado = "aviso" | "info" | "ok" | "error" | "neutro";

export interface EntradaEstadoVisual {
  reservaEstado: string;
  canceladoMotivo?: string | null;
  pagoEstado?: "REPORTADO" | "VERIFICADO" | "RECHAZADO" | string | null;
  requiereRevisionMonto?: boolean | null;
}

export interface VistaEstadoVisual {
  estado: EstadoVisualPago;
  tono: TonoEstado;
  /** Claves del diccionario i18n. */
  claveTitulo: Clave;
  claveMensaje: Clave;
  /** Etiqueta corta para chips y listas. */
  claveChip: Clave;
}

const VISTAS: Record<EstadoVisualPago, Omit<VistaEstadoVisual, "estado">> = {
  PENDIENTE_PAGO: { tono: "aviso", claveTitulo: "ev.pendiente_titulo", claveMensaje: "ev.pendiente_msg", claveChip: "ev.pendiente_chip" },
  PAGO_PENDIENTE_CONFIRMACION: { tono: "info", claveTitulo: "ev.verificando_titulo", claveMensaje: "ev.verificando_msg", claveChip: "ev.verificando_chip" },
  RESERVA_CONFIRMADA: { tono: "ok", claveTitulo: "ev.confirmada_titulo", claveMensaje: "ev.confirmada_msg", claveChip: "ev.confirmada_chip" },
  PAGO_NO_CONFIRMADO: { tono: "error", claveTitulo: "ev.no_confirmado_titulo", claveMensaje: "ev.no_confirmado_msg", claveChip: "ev.no_confirmado_chip" },
  SOLICITUD_VENCIDA: { tono: "neutro", claveTitulo: "ev.vencida_titulo", claveMensaje: "ev.vencida_msg", claveChip: "ev.vencida_chip" },
  REQUIERE_REVISION_MONTO: { tono: "aviso", claveTitulo: "ev.monto_titulo", claveMensaje: "ev.monto_msg", claveChip: "ev.monto_chip" },
};

const MOTIVOS_VENCIDA = new Set(["PAGO_EXPIRADO", "VERIFICACION_VENCIDA"]);
const MOTIVOS_NO_CONFIRMADO = new Set(["PAGO_RECHAZADO", "PAGO_NO_VERIFICADO"]);

/** Devuelve el estado visual o `null` cuando la reserva no tiene nada que ver con un pago (en curso, completada, cancelada normal…). */
export function estadoVisualPago(e: EntradaEstadoVisual): EstadoVisualPago | null {
  const { reservaEstado, canceladoMotivo, pagoEstado } = e;
  if (reservaEstado === "CANCELADA") {
    if (canceladoMotivo && MOTIVOS_VENCIDA.has(canceladoMotivo)) return "SOLICITUD_VENCIDA";
    if ((canceladoMotivo && MOTIVOS_NO_CONFIRMADO.has(canceladoMotivo)) || pagoEstado === "RECHAZADO") return "PAGO_NO_CONFIRMADO";
    return null;
  }
  if (reservaEstado === "PENDIENTE_PAGO") {
    if (pagoEstado === "RECHAZADO") return "PAGO_NO_CONFIRMADO";
    if (pagoEstado === "REPORTADO") return e.requiereRevisionMonto ? "REQUIERE_REVISION_MONTO" : "PAGO_PENDIENTE_CONFIRMACION";
    return "PENDIENTE_PAGO";
  }
  if (reservaEstado === "CONFIRMADA") return "RESERVA_CONFIRMADA";
  return null;
}

export function vistaEstadoVisual(e: EntradaEstadoVisual): VistaEstadoVisual | null {
  const estado = estadoVisualPago(e);
  return estado ? { estado, ...VISTAS[estado] } : null;
}

/** El importe se confirma solo con pagos VERIFICADOS; el saldo se calcula, nunca se guarda. */
export function calcularSaldo(totalCop: number, confirmadoCop: number): { saldo: number; totalmentePagado: boolean } {
  const saldo = Math.max(0, Math.round(totalCop) - Math.round(confirmadoCop));
  return { saldo, totalmentePagado: totalCop > 0 && saldo === 0 };
}
