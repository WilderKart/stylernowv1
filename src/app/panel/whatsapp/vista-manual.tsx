"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { guardarPlantillaWhatsApp } from "@/app/panel/whatsapp-manual/actions";
import { INFO_TIPOS, PLANTILLAS_POR_DEFECTO, VARIABLES_MANUALES, type TipoMensaje } from "@/lib/whatsapp-manual/plantillas";

type Plantilla = { tipo: TipoMensaje; cuerpo: string; personalizada: boolean };

/**
 * WhatsApp manual: cómo funciona y plantillas de mensajes del negocio. No hay envío automático, ni saldo, ni campañas:
 * StylerNow prepara el texto y la persona lo envía desde WhatsApp.
 */
export function VistaWhatsAppManual({ negocioId, plantillas, errorInicial }: { negocioId: string; plantillas: Plantilla[] | null; errorInicial: string | null }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-8 sm:px-10 lg:max-w-4xl">
      <div>
        <h1 className="font-display mb-1 text-[22px] font-bold uppercase text-text">WhatsApp</h1>
        <p className="text-[12px] text-text-faint">Prepara mensajes para tus clientes con los datos reales de la reserva y ábrelos en WhatsApp.</p>
      </div>

      <Card>
        <p className="text-[13px] font-bold text-text">Cómo funciona</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[12.5px] text-text-muted">
          <li>
            Abre una reserva en la <a className="font-semibold underline" href="/panel/agenda">Agenda</a> (o la ficha de un cliente) y elige <strong>WhatsApp con el cliente</strong>.
          </li>
          <li>Revisa y, si quieres, edita el mensaje. Después elige <strong>Abrir WhatsApp</strong>.</li>
          <li>WhatsApp se abre con el chat y el texto listos. <strong>Tú lo envías desde WhatsApp</strong>: StylerNow no envía nada solo.</li>
          <li>Vuelve a StylerNow y, si quieres, anota si pudiste contactar al cliente.</li>
        </ol>
        <p className="mt-3 text-[11.5px] text-text-faint">
          Para ver las citas del día que faltan por contactar, usa la vista <strong>Por contactar</strong> de la Agenda. Este modo no tiene costo ni consume saldo.
        </p>
      </Card>

      <section aria-labelledby="titulo-plantillas">
        <h2 id="titulo-plantillas" className="mb-1 font-mono text-xs font-bold uppercase tracking-[0.72px] text-text">
          Plantillas de mensajes
        </h2>
        <p className="mb-3 text-[12px] text-text-faint">
          Puedes cambiar el texto base de cada mensaje. Variables disponibles: {VARIABLES_MANUALES.map((v) => `{${v}}`).join(" ")}. Si un dato no existe (por ejemplo, la
          dirección), esa línea simplemente no aparece. Solo tu negocio ve y edita sus plantillas.
        </p>
        {plantillas === null ? (
          <p className="text-[12.5px] font-semibold text-danger" role="alert">
            {errorInicial ?? "No pudimos cargar las plantillas."}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {plantillas.map((p) => (
              <TarjetaPlantilla key={p.tipo} negocioId={negocioId} plantilla={p} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function TarjetaPlantilla({ negocioId, plantilla }: { negocioId: string; plantilla: Plantilla }) {
  const [texto, setTexto] = useState(plantilla.cuerpo);
  const [guardado, setGuardado] = useState(plantilla.cuerpo);
  const [personalizada, setPersonalizada] = useState(plantilla.personalizada);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idCampo = `plantilla-${plantilla.tipo}`;
  const cambio = texto.trim() !== guardado.trim();

  async function guardar() {
    setOcupado(true);
    setError(null);
    const r = await guardarPlantillaWhatsApp(negocioId, plantilla.tipo, texto.trim());
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    setGuardado(texto.trim());
    setPersonalizada(true);
    toast.success("Plantilla guardada.");
  }

  async function restablecer() {
    setOcupado(true);
    setError(null);
    const r = await guardarPlantillaWhatsApp(negocioId, plantilla.tipo, null);
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    const base = PLANTILLAS_POR_DEFECTO[plantilla.tipo];
    setTexto(base);
    setGuardado(base);
    setPersonalizada(false);
    toast.success("Se restableció la plantilla por defecto.");
  }

  return (
    <Card>
      <label htmlFor={idCampo} className="text-[13px] font-bold text-text">
        {INFO_TIPOS[plantilla.tipo].etiqueta}
        <span className="ml-2 text-[11px] font-normal text-text-faint">{personalizada ? "Personalizada" : "Por defecto"}</span>
      </label>
      <textarea
        id={idCampo}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        rows={6}
        maxLength={900}
        className="mt-2 w-full border-2 border-border bg-bg p-3 text-[13.5px] leading-[20px] text-text outline-none focus:shadow-hard"
      />
      {error ? (
        <p className="mt-1 text-[12px] font-semibold text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={ocupado || !cambio || texto.trim().length < 5} onClick={() => void guardar()}>
          Guardar
        </Button>
        {personalizada ? (
          <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => void restablecer()}>
            Restablecer
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
