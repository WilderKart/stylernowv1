import { construirEnlaceWhatsApp } from "./enlace";

/**
 * Botón «Escribir por WhatsApp» del cliente hacia el negocio (punto 6 del programa de cierre).
 *
 * Solo abre WhatsApp con el chat y un texto prellenado; no envía nada ni usa la API de WhatsApp.
 * El número es el `telefono_contacto` que el negocio publica en «Perfil público». La base no lo entrega
 * a visitantes anónimos (migración 114, contra el raspado de datos): por eso la pantalla pide iniciar sesión.
 */
export interface ContextoMensaje {
  negocio: string;
  /** Código corto de la cita (si el mensaje es sobre una reserva). */
  codigoCita?: string | null;
  /** Fecha y hora de la cita ya formateadas para mostrar. */
  fechaCita?: string | null;
}

export function mensajeClienteANegocio(c: ContextoMensaje): string {
  const saludo = `Hola, ${c.negocio}.`;
  if (c.codigoCita) {
    const cuando = c.fechaCita ? ` del ${c.fechaCita}` : "";
    return `${saludo} Te escribo por mi cita ${c.codigoCita}${cuando}, reservada en StylerNow.`;
  }
  return `${saludo} Te escribo desde tu perfil en StylerNow.`;
}

/** URL de wa.me lista para un enlace, o null si el negocio no tiene un número válido. */
export function enlaceClienteANegocio(telefono: string | null | undefined, c: ContextoMensaje): string | null {
  const r = construirEnlaceWhatsApp(telefono, mensajeClienteANegocio(c));
  return r.ok ? r.url : null;
}
