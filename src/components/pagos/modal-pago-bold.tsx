"use client";

import { consultarEstadoPagoBold } from "@/app/panel/suscripcion/bold-actions";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Clock, Loader2, X, XCircle } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Pago con Bold (API Link de Pagos): el checkout vive en checkout.bold.co y se abre en otra pestaña; esta ventana
 * queda detrás mostrando el estado REAL del cobro. El estado nunca lo decide el navegador: se consulta al servidor,
 * que lo confirma contra la API de Bold (y el webhook firmado lo aplica de forma idempotente).
 * Es la misma pantalla para pruebas y producción: el ambiente solo se ve en la consola de administración.
 */

const SONDEO_MS = 4000;

export interface CobroBold {
  pagoId: string;
  url: string;
  titulo?: string;
}

type Fase = "esperando" | "aprobado" | "rechazado" | "revision";

export function ModalPagoBold({
  cobro,
  onCerrar,
  onAprobado,
  onReintentar,
}: {
  cobro: CobroBold | null;
  onCerrar: () => void;
  onAprobado: () => void;
  onReintentar: () => void;
}) {
  const [fase, setFase] = useState<Fase>("esperando");
  const pagoId = cobro?.pagoId ?? null;
  const url = cobro?.url ?? null;

  useEffect(() => {
    if (!url) return;
    // El navegador puede bloquear la pestaña (se abre tras una espera): el botón «Abrir Bold» es el respaldo.
    window.open(url, "_blank", "noopener,noreferrer");
  }, [url]);

  useEffect(() => {
    if (!pagoId || fase !== "esperando") return;
    let activo = true;
    const consultar = async () => {
      try {
        const r = await consultarEstadoPagoBold(pagoId);
        if (!activo) return;
        if (r.estado === "APROBADO") setFase("aprobado");
        else if (r.estado === "EN_REVISION") setFase("revision");
        else if (r.estado === "RECHAZADO") setFase("rechazado");
      } catch {
        /* un fallo de red no cambia el estado: se pregunta de nuevo en el siguiente sondeo */
      }
    };
    const t = setInterval(consultar, SONDEO_MS);
    return () => {
      activo = false;
      clearInterval(t);
    };
  }, [pagoId, fase]);

  useEffect(() => {
    if (!cobro) return;
    const alTeclear = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", alTeclear);
    return () => document.removeEventListener("keydown", alTeclear);
  }, [cobro, onCerrar]);

  if (!cobro) return null;

  const contenido: Record<Fase, { icono: React.ReactNode; titulo: string; texto: string }> = {
    esperando: {
      icono: <Loader2 className="size-9 animate-spin text-accent-text" aria-hidden />,
      titulo: "Completa el pago en Bold",
      texto: "Abrimos el pago seguro de Bold en otra pestaña. Cuando termines, esta ventana se actualiza sola. Si cerraste la pestaña, puedes abrirla de nuevo.",
    },
    aprobado: {
      icono: <CheckCircle2 className="size-9 text-[var(--pn-green,#166b47)]" aria-hidden />,
      titulo: "¡Pago aprobado!",
      texto: "Recibimos tu pago. Estamos actualizando tu cuenta.",
    },
    rechazado: {
      icono: <XCircle className="size-9 text-danger" aria-hidden />,
      titulo: "El pago no se completó",
      texto: "El pago fue rechazado, cancelado o venció. No se te cobró. Puedes intentarlo de nuevo con otro medio de pago.",
    },
    revision: {
      icono: <Clock className="size-9 text-accent-text" aria-hidden />,
      titulo: "Estamos revisando tu pago",
      texto: "Bold reporta un cobro que no podemos aplicar automáticamente. No vuelvas a pagar: el equipo de StylerNow lo revisará.",
    },
  };
  const c = contenido[fase];

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[var(--scrim)] p-4 sm:items-center" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="modal-bold-titulo" aria-describedby="modal-bold-texto" className="relative w-full max-w-md rounded-3xl border border-border bg-bg p-6 shadow-xl">
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="sn-iconbtn absolute top-3 right-3">
          <X aria-hidden />
        </button>
        <div className="flex flex-col items-center gap-3 pt-2 text-center">
          <div aria-live="polite">{c.icono}</div>
          <h2 id="modal-bold-titulo" className="m-0 text-[20px] font-extrabold">
            {c.titulo}
          </h2>
          <p id="modal-bold-texto" role="status" className="m-0 text-[14px] leading-snug text-text-muted">
            {c.texto}
          </p>
          {cobro.titulo ? <p className="m-0 text-[12px] text-text-faint">{cobro.titulo}</p> : null}
        </div>
        <div className="mt-5 flex flex-col gap-2">
          {fase === "esperando" ? (
            <Button type="button" variant="secondary" onClick={() => window.open(cobro.url, "_blank", "noopener,noreferrer")}>
              Abrir Bold
            </Button>
          ) : null}
          {fase === "aprobado" ? (
            <Button type="button" onClick={onAprobado}>
              Listo
            </Button>
          ) : null}
          {fase === "rechazado" ? (
            <Button type="button" onClick={onReintentar}>
              Intentar de nuevo
            </Button>
          ) : null}
          {fase !== "aprobado" ? (
            <Button type="button" variant="ghost" onClick={onCerrar}>
              {fase === "rechazado" || fase === "revision" ? "Cerrar" : "Cerrar y pagar después"}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
