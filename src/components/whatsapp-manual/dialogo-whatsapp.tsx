"use client";

import { useEffect, useRef } from "react";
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
  const panelRef = useRef<HTMLDivElement>(null);

  // Escape cierra (salvo que el diálogo de confirmación interno esté abierto: ese lo gestiona él) y el foco entra al abrir y vuelve al cerrar.
  useEffect(() => {
    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    function alTeclear(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-slot="confirm-content"]')) return;
      onCerrar();
    }
    document.addEventListener("keydown", alTeclear);
    return () => {
      document.removeEventListener("keydown", alTeclear);
      anterior?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCerrar} role="presentation">
      <div
        ref={panelRef}
        tabIndex={-1}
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
