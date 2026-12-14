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

/** Espera progresiva entre consultas (ms): empieza rápido y se aleja para no saturar al servidor ni a Bold. */
const ESPERAS_MS = [4000, 4000, 4000, 6000, 8000, 10000, 15000, 20000, 30000];
const OCULTA_MS = 30000;
/** Pasado este tiempo se deja de preguntar sola; el plan igualmente se activa por el aviso de Bold. */
const LIMITE_MS = 20 * 60_000;

export interface CobroBold {
  pagoId: string;
  url: string;
  titulo?: string;
  /** Bold ya tiene una transacción de este cobro esperando al banco (PSE): no se abre otra vez el checkout. */
  enProceso?: boolean;
}

type Fase = "esperando" | "enProceso" | "tardando" | "aprobado" | "rechazado" | "revision";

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
  const enProceso = cobro?.enProceso === true;

  useEffect(() => {
    if (!url || enProceso) return;
    // El navegador puede bloquear la pestaña (se abre tras una espera): el botón «Abrir Bold» es el respaldo.
    window.open(url, "_blank", "noopener,noreferrer");
  }, [url, enProceso]);

  const [verificaciones, setVerificaciones] = useState(0);
  const [verificandoAhora, setVerificandoAhora] = useState(false);
  const [ultimaConsulta, setUltimaConsulta] = useState<string | null>(null);

  /** Consulta inmediata pedida por la persona: siempre deja a la vista qué se encontró. */
  async function verificarAhora() {
    if (!pagoId || verificandoAhora) return;
    setVerificandoAhora(true);
    try {
      const r = await consultarEstadoPagoBold(pagoId);
      if (r.estado === "APROBADO") return setFase("aprobado");
      if (r.estado === "EN_REVISION") return setFase("revision");
      if (r.estado === "RECHAZADO") return setFase("rechazado");
      setFase("esperando");
      setVerificaciones((v) => v + 1);
    } catch {
      /* sin red: se informa abajo con la hora de la consulta */
    } finally {
      setUltimaConsulta(new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      setVerificandoAhora(false);
    }
  }
  useEffect(() => {
    if (!pagoId || fase !== "esperando") return;
    let activo = true;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const inicio = Date.now();
    let intento = 0;
    const programar = (ms: number) => {
      temporizador = setTimeout(consultar, ms);
    };
    const consultar = async () => {
      if (!activo) return;
      if (Date.now() - inicio > LIMITE_MS) return setFase("tardando");
      // Pestaña en segundo plano: no se consulta, solo se vuelve a mirar más tarde.
      if (document.hidden) return programar(OCULTA_MS);
      try {
        const r = await consultarEstadoPagoBold(pagoId);
        if (!activo) return;
        if (r.estado === "APROBADO") return setFase("aprobado");
        if (r.estado === "EN_REVISION") return setFase("revision");
        if (r.estado === "RECHAZADO") return setFase("rechazado");
      } catch {
        /* un fallo de red no cambia el estado: se pregunta de nuevo con más espera */
      }
      intento += 1;
      programar(ESPERAS_MS[Math.min(intento, ESPERAS_MS.length - 1)]);
    };
    programar(ESPERAS_MS[0]);
    return () => {
      activo = false;
      if (temporizador) clearTimeout(temporizador);
    };
  }, [pagoId, fase, verificaciones]);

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
    enProceso: {
      icono: <Clock className="size-9 text-accent-text" aria-hidden />,
      titulo: "Tu pago está en proceso",
      texto: "Bold está esperando la respuesta de tu banco. No pagues de nuevo: podrían cobrarte dos veces. Cuando el banco confirme, tu plan se activa solo; puede tardar unos minutos.",
    },
    tardando: {
      icono: <Clock className="size-9 text-accent-text" aria-hidden />,
      titulo: "Seguimos esperando la confirmación",
      texto: "Todavía no recibimos la confirmación de Bold. Si ya pagaste, tu plan se activa solo cuando Bold lo confirme; puedes cerrar esta ventana. También puedes verificar de nuevo ahora.",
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
  const faseVista: Fase = fase === "esperando" && enProceso ? "enProceso" : fase;
  const c = contenido[faseVista];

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
          {faseVista === "esperando" ? (
            <Button type="button" variant="secondary" onClick={() => window.open(cobro.url, "_blank", "noopener,noreferrer")}>
              Abrir Bold
            </Button>
          ) : null}
          {faseVista === "enProceso" || fase === "tardando" ? (
            <Button
              type="button"
              variant="secondary"
              loading={verificandoAhora}
              onClick={() => void verificarAhora()}
            >
              {faseVista === "enProceso" ? "Verificar ahora" : "Verificar de nuevo"}
            </Button>
          ) : null}
          {ultimaConsulta && fase !== "aprobado" && fase !== "rechazado" && fase !== "revision" ? (
            <p role="status" className="m-0 text-center text-[12px] text-text-muted">
              Consultamos a Bold a las {ultimaConsulta}: el banco todavía no confirma. Vuelve a verificar en unos minutos.
            </p>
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
