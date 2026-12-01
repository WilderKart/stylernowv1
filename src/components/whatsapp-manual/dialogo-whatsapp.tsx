"use client";

import { ContenidoWhatsApp, type ContextoWhatsApp } from "./contenido-whatsapp";
import type { TipoMensaje } from "@/lib/whatsapp-manual/plantillas";

/** Ventana flotante para usar el WhatsApp manual fuera del detalle de una reserva (lista «Por contactar» y ficha del cliente). */
export function DialogoWhatsApp({
  contexto,
  tipoInicial,
  clienteNombre,
  onCerrar,
  onRegistrado,
}: {
  contexto: ContextoWhatsApp;
  tipoInicial: TipoMensaje;
  clienteNombre: string;
  onCerrar: () => void;
  onRegistrado?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCerrar} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`WhatsApp con ${clienteNombre}`}
        className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-app p-5 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-[15px] font-bold text-text">{clienteNombre}</p>
        <ContenidoWhatsApp contexto={contexto} tipoInicial={tipoInicial} clienteNombre={clienteNombre} onVolver={onCerrar} onRegistrado={onRegistrado} />
      </div>
    </div>
  );
}
