"use client";

/**
 * Los cobros de adicionales (barberos, sedes, Mi Marca, WhatsApp, Ads) están PREPARADOS PARA BOLD y NO ACTIVADOS: Mercado Pago está
 * retirado (migración 229) y estos productos se cobrarán únicamente con Bold. Mientras tanto la acción del servidor responde con un
 * mensaje claro y no crea ningún pago, así que este modal nunca llega a abrirse; se conserva la misma forma para que las pantallas
 * no cambien cuando se active Bold (la suscripción ya paga con `ModalPagoBold`).
 */
export interface CobroModal {
  pagoId: string;
  preferenciaId: string;
  url: string;
  titulo?: string;
}

export function ModalPagoPendienteBold(_props: { cobro: CobroModal | null; onCerrar: () => void; onAprobado: () => void; onReintentar: () => void }) {
  void _props;
  return null;
}
