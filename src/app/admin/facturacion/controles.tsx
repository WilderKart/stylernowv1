"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { accionFiscal, descargarComoAdmin, procesarColaAhora, type ResultadoAdmin } from "./actions";

export const CAMPO = "min-h-11 w-full min-w-0 border-2 border-border bg-bg px-2.5 text-[13.5px] text-text";

function Aviso({ r }: { r: ResultadoAdmin | null }) {
  if (!r) return null;
  return <p role="status" className={`text-[12.5px] ${r.ok ? "text-text" : "text-danger"}`}>{r.ok ? r.mensaje : r.error}</p>;
}

/** Formulario de una acción administrativa: pide confirmación y evita el doble envío. */
export function FormularioFiscal({ accion, id, boton, confirmar, motivo = true, children }: { accion: string; id?: string; boton: string; confirmar: string; motivo?: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [ocupado, iniciar] = useTransition();
  const [r, setR] = useState<ResultadoAdmin | null>(null);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!window.confirm(confirmar)) return;
        const datos = new FormData(e.currentTarget);
        iniciar(async () => {
          const res = await accionFiscal(datos);
          setR(res);
          if (res.ok) router.refresh();
        });
      }}
    >
      <input type="hidden" name="accion" value={accion} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {children}
      {motivo ? <input className={CAMPO} name="motivo" placeholder="Motivo (mínimo 10 caracteres)" minLength={10} required /> : null}
      <Button type="submit" size="sm" loading={ocupado}>{boton}</Button>
      <Aviso r={r} />
    </form>
  );
}

export function BotonProcesar() {
  const router = useRouter();
  const [ocupado, iniciar] = useTransition();
  const [r, setR] = useState<ResultadoAdmin | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button size="sm" loading={ocupado} onClick={() => iniciar(async () => { setR(await procesarColaAhora()); router.refresh(); })}>Procesar cola ahora</Button>
      <Aviso r={r} />
    </div>
  );
}

export function Descargas({ id, disponibles }: { id: string; disponibles: ("pdf" | "xml" | "adjunto")[] }) {
  const [ocupado, iniciar] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (disponibles.length === 0) return <p className="text-[12.5px] text-text-muted">Sin archivos todavía.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {disponibles.map((c) => (
        <Button key={c} size="sm" disabled={ocupado} onClick={() => iniciar(async () => {
          const r = await descargarComoAdmin(id, c);
          if (r.ok) window.location.assign(r.url);
          else setError(r.error);
        })}>
          {c === "adjunto" ? "AttachedDocument" : c.toUpperCase()}
        </Button>
      ))}
      {error ? <span className="text-[12.5px] text-danger">{error}</span> : null}
    </div>
  );
}
