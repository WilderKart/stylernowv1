"use client";

import { Button } from "@/components/ui/button";
import { AlertTriangle, X } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Aviso centrado cuando un pago NO puede avanzar (por ejemplo, faltan los datos de facturación). Mismo estilo que el modal de pago:
 * el usuario lo cierra con la X, con «Entendido» o con Escape, y además se cierra solo con una cuenta regresiva (se pausa mientras
 * el puntero está encima, para no quitarle el mensaje a quien todavía lo está leyendo).
 */
export interface AvisoPagoDatos {
  titulo: string;
  texto: string;
  /** Si existe, se muestra un botón principal que lleva al sitio donde se corrige el problema. */
  accion?: { etiqueta: string; onClick: () => void };
}

const SEGUNDOS = 12;

export function AvisoPago({ aviso, onCerrar }: { aviso: AvisoPagoDatos | null; onCerrar: () => void }) {
  return aviso ? <ContenidoAviso key={`${aviso.titulo}|${aviso.texto}`} aviso={aviso} onCerrar={onCerrar} /> : null;
}

function ContenidoAviso({ aviso, onCerrar }: { aviso: AvisoPagoDatos; onCerrar: () => void }) {
  const [restante, setRestante] = useState(SEGUNDOS);
  const [pausado, setPausado] = useState(false);

  useEffect(() => {
    if (pausado) return;
    if (restante <= 0) {
      onCerrar();
      return;
    }
    const t = setTimeout(() => setRestante((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [pausado, restante, onCerrar]);

  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCerrar();
    };
    document.addEventListener("keydown", alTeclear);
    return () => document.removeEventListener("keydown", alTeclear);
  }, [onCerrar]);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[var(--scrim)] p-4" role="presentation" onClick={onCerrar}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="aviso-pago-titulo"
        aria-describedby="aviso-pago-texto"
        className="relative w-full max-w-md overflow-hidden rounded-3xl border border-border bg-bg p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setPausado(true)}
        onMouseLeave={() => setPausado(false)}
      >
        <button type="button" onClick={onCerrar} aria-label="Cerrar aviso" className="sn-iconbtn absolute top-3 right-3">
          <X aria-hidden />
        </button>
        <div className="flex flex-col items-center gap-3 pt-2 text-center">
          <AlertTriangle className="size-9 text-accent-text" aria-hidden />
          <h2 id="aviso-pago-titulo" className="m-0 text-[20px] font-extrabold">
            {aviso.titulo}
          </h2>
          <p id="aviso-pago-texto" className="m-0 text-[14px] leading-snug text-text-muted">
            {aviso.texto}
          </p>
        </div>
        <div className="mt-5 flex flex-col gap-2">
          {aviso.accion ? (
            <Button type="button" autoFocus onClick={aviso.accion.onClick}>
              {aviso.accion.etiqueta}
            </Button>
          ) : null}
          <Button type="button" variant={aviso.accion ? "ghost" : "primary"} autoFocus={!aviso.accion} onClick={onCerrar}>
            Entendido
          </Button>
        </div>
        <p className="mt-3 mb-0 text-center text-[11px] text-text-faint" aria-hidden>
          {pausado ? "Cierre automático en pausa" : `Se cierra en ${restante} s`}
        </p>
        <div className="absolute inset-x-0 bottom-0 h-1 bg-border" aria-hidden>
          <div className="h-full bg-accent transition-[width] duration-1000 ease-linear" style={{ width: `${(restante / SEGUNDOS) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
