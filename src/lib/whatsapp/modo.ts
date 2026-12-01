/**
 * Modo del módulo de WhatsApp.
 *
 * FASE ACTUAL: WhatsApp MANUAL (enlace oficial wa.me). StylerNow prepara el mensaje y la persona lo envía desde WhatsApp. No hay API,
 * proveedor, webhooks, cuotas, recargas ni campañas. Todo el módulo «API» (migración 120: cuotas, recargas, plantillas con aprobación de Meta,
 * campañas, lotes) se CONSERVA íntegro, pero está desactivado: no se muestra y las acciones que cobran o programan envíos se rechazan en el servidor.
 *
 * Para reactivarlo en una fase futura basta definir WHATSAPP_API_ACTIVA=1 una vez exista un proveedor oficial conectado y probado.
 */
export function whatsappApiActiva(): boolean {
  return process.env.WHATSAPP_API_ACTIVA === "1";
}

export const MENSAJE_API_INACTIVA =
  "El envío automático de WhatsApp todavía no está disponible. Por ahora puedes preparar mensajes y abrirlos en WhatsApp desde las reservas y las fichas de clientes.";

export function bloqueoApiInactiva(): { ok: false; error: string } {
  return { ok: false, error: MENSAJE_API_INACTIVA };
}
