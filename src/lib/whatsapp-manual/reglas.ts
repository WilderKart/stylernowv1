import type { TipoMensaje } from "./plantillas";

/**
 * Qué mensajes tienen sentido según el estado de la reserva. Evita enviar «te confirmamos tu cita» a una cita cancelada
 * o «gracias por visitarnos» a alguien que aún no ha venido. No cambia la reserva: solo decide qué opciones se ofrecen.
 */
const SIEMPRE: TipoMensaje[] = ["UBICACION", "INFORMACION", "PERSONALIZADO"];

const POR_ESTADO: Record<string, TipoMensaje[]> = {
  PENDIENTE_PAGO: ["CANCELACION", ...SIEMPRE],
  CONFIRMADA: ["CONFIRMACION", "RECORDATORIO", "SOLICITAR_CONFIRMACION", "REPROGRAMACION", "CANCELACION", ...SIEMPRE],
  EN_CURSO: [...SIEMPRE],
  COMPLETADA: ["AGRADECIMIENTO", "SEGUIMIENTO", ...SIEMPRE],
  NO_SHOW: ["SEGUIMIENTO", ...SIEMPRE],
  CANCELADA: ["CANCELACION", ...SIEMPRE],
};

/** Tipos que hablan de una cita futura: no tienen sentido si la hora ya pasó. */
const SOLO_FUTURO: TipoMensaje[] = ["CONFIRMACION", "RECORDATORIO", "SOLICITAR_CONFIRMACION"];

export function tiposPermitidosParaReserva(estado: string | null | undefined): TipoMensaje[] {
  return POR_ESTADO[estado ?? ""] ?? [...SIEMPRE];
}

/** Tipos disponibles desde la ficha de un cliente, sin reserva concreta. */
export const TIPOS_SIN_RESERVA: TipoMensaje[] = ["UBICACION", "AGRADECIMIENTO", "SEGUIMIENTO", "INFORMACION", "PERSONALIZADO"];

export function validarTipoParaReserva(
  tipo: TipoMensaje,
  estado: string | null | undefined,
  horaInicioISO: string | null | undefined,
  ahora: Date = new Date()
): { ok: true } | { ok: false; mensaje: string } {
  if (!tiposPermitidosParaReserva(estado).includes(tipo)) {
    return { ok: false, mensaje: "Ese mensaje no corresponde al estado actual de la reserva." };
  }
  if (SOLO_FUTURO.includes(tipo)) {
    const t = horaInicioISO ? new Date(horaInicioISO).getTime() : NaN;
    if (!Number.isFinite(t) || t < ahora.getTime()) return { ok: false, mensaje: "La hora de esta cita ya pasó; no tiene sentido recordarla o confirmarla." };
  }
  return { ok: true };
}

export const ESTADOS_CONTACTO = ["PENDIENTE", "CONTACTO_REALIZADO", "NO_SE_PUDO_CONTACTAR", "CLIENTE_RESPONDIO"] as const;
export type EstadoContacto = (typeof ESTADOS_CONTACTO)[number];

/** Texto para el usuario: son registros que declara él, no estados de WhatsApp. */
export const ETIQUETA_ESTADO_CONTACTO: Record<EstadoContacto, string> = {
  PENDIENTE: "Pendiente de contacto",
  CONTACTO_REALIZADO: "Contacto realizado (marcado por el negocio)",
  NO_SE_PUDO_CONTACTAR: "No se pudo contactar",
  CLIENTE_RESPONDIO: "Cliente respondió (registrado manualmente)",
};

/** Mensaje que se propone primero según el estado de la reserva (la persona puede cambiarlo). */
export function tipoSugerido(estado: string | null | undefined): TipoMensaje {
  switch (estado) {
    case "CONFIRMADA":
      return "RECORDATORIO";
    case "COMPLETADA":
      return "AGRADECIMIENTO";
    case "CANCELADA":
      return "CANCELACION";
    case "NO_SHOW":
      return "SEGUIMIENTO";
    default:
      return "PERSONALIZADO";
  }
}

export interface ContactoResumen {
  motivo: TipoMensaje;
  estado: EstadoContacto;
}

/** Mensajes cuyo objetivo es asegurar la asistencia: son los que sacan una cita de «pendiente de contacto». */
const MOTIVOS_DE_ASISTENCIA: TipoMensaje[] = ["CONFIRMACION", "RECORDATORIO", "SOLICITAR_CONFIRMACION"];

export type SituacionContacto = "NO_APLICA" | "PENDIENTE" | "CONTACTADO" | "NO_SE_PUDO";

/**
 * Situación de una cita respecto del contacto con el cliente. Solo aplica a citas CONFIRMADAS.
 * «Contactado» = el negocio declaró haber contactado al cliente (o que respondió); «no se pudo» sigue necesitando otro intento.
 */
export function situacionDeContacto(estadoReserva: string | null | undefined, contactos: ContactoResumen[]): SituacionContacto {
  if (estadoReserva !== "CONFIRMADA") return "NO_APLICA";
  const relevantes = contactos.filter((c) => MOTIVOS_DE_ASISTENCIA.includes(c.motivo) && c.estado !== "PENDIENTE");
  if (relevantes.some((c) => c.estado === "CONTACTO_REALIZADO" || c.estado === "CLIENTE_RESPONDIO")) return "CONTACTADO";
  if (relevantes.some((c) => c.estado === "NO_SE_PUDO_CONTACTAR")) return "NO_SE_PUDO";
  return "PENDIENTE";
}
