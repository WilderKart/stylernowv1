"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { confirmar } from "@/components/ui/confirmar";
import { formatCOP } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmarDevolucion, type Devolucion } from "./actions";

const MOTIVO: Record<string, string> = {
  CANCELACION_CLIENTE_VENTANA_TOTAL: "Canceló a tiempo (devolución total del anticipo)",
  CANCELACION_CLIENTE_VENTANA_PARCIAL: "Canceló en la ventana parcial",
  CANCELACION_NEGOCIO: "Cancelaste la cita",
  NO_SHOW_STAFF: "El profesional no se presentó",
  AJUSTE_SERVICIO: "Ajuste del servicio",
  RESOLUCION_DISPUTA: "Resolución de una disputa",
  CORTESIA_COMERCIAL: "Cortesía comercial",
};

function fecha(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function Fila({ d, alCambiar }: { d: Devolucion; alCambiar: () => void }) {
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const hecha = d.estado === "REEMBOLSADO";

  function marcar() {
    setError(null);
    iniciar(async () => {
      const ok = await confirmar(
        `Confirma que ya devolviste ${formatCOP(d.monto)} a ${d.clienteNombre ?? "el cliente"}. Se le avisará por correo y notificación y no se puede deshacer.`,
        { titulo: "¿Ya devolviste el dinero?", confirmar: "Sí, ya devolví" },
      );
      if (!ok) return;
      const r = await confirmarDevolucion(d.id, referencia);
      if (!r.ok) return setError(r.error);
      alCambiar();
    });
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="m-0 text-[16px] font-bold">{d.clienteNombre ?? "Cliente"}</p>
          <p className="m-0 text-[13px] text-text-muted">
            Cita del {fecha(d.horaCita)} · cancelada el {fecha(d.creadaAt)}
          </p>
          <p className="m-0 text-[13px] text-text-muted">{MOTIVO[d.motivo] ?? d.motivo} ({d.pct}% del anticipo)</p>
          {d.clienteTelefono ? <p className="m-0 text-[13px]">Contacto: {d.clienteTelefono}</p> : null}
        </div>
        <div className="text-right">
          <p className="m-0 font-mono text-[22px] font-bold tabular-nums text-signal">{formatCOP(d.monto)}</p>
          {d.pagoMonto ? <p className="m-0 text-[12px] text-text-muted">de {formatCOP(d.pagoMonto)} pagados</p> : null}
        </div>
      </div>
      {hecha ? (
        <p className="m-0 text-[13px] font-bold text-[#16a34a]">
          Devuelta el {fecha(d.confirmadaAt)}
          {d.referencia ? ` · Ref. ${d.referencia}` : ""}
        </p>
      ) : (
        <>
          <p className="m-0 border-l-4 border-accent bg-accent-soft px-3 py-2 text-[13px]">
            Devuelve este dinero desde tu cuenta de Wompi (Transacciones → la transacción{d.idTransaccion ? ` ${d.idTransaccion}` : ""}) o por transferencia, y luego márcalo aquí.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[12px] font-bold">
              Referencia de la devolución (opcional)
              <input
                className="h-10 w-full border-2 border-border bg-bg px-3 text-[14px] text-text outline-none focus:border-accent"
                value={referencia} maxLength={80} onChange={(e) => setReferencia(e.target.value)} disabled={pendiente}
              />
            </label>
            <Button size="md" loading={pendiente} disabled={pendiente} onClick={marcar}>
              Ya devolví
            </Button>
          </div>
          {error ? <p role="alert" className="m-0 text-[13px] font-bold text-[#dc2626]">{error}</p> : null}
        </>
      )}
    </Card>
  );
}

export function VistaDevoluciones({ pendientes, hechas }: { pendientes: Devolucion[]; hechas: Devolucion[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<"pendientes" | "hechas">("pendientes");
  const lista = tab === "pendientes" ? pendientes : hechas;
  const alCambiar = () => router.refresh();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="m-0 text-[26px] font-bold normal-case">Devoluciones</h1>
        <p className="m-0 mt-1 font-sans text-[14px] text-text-muted normal-case">
          Cuando un cliente cancela y le corresponde una devolución, el dinero está en tu cuenta de Wompi: devuélvelo desde allí y confírmalo aquí.
          StylerNow no retiene ni mueve ese dinero.
        </p>
      </div>
      <div role="tablist" className="flex gap-2">
        {([["pendientes", `Pendientes (${pendientes.length})`], ["hechas", "Hechas"]] as const).map(([id, titulo]) => (
          <button
            key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`min-h-10 border-2 px-4 text-[14px] font-bold ${tab === id ? "border-signal bg-[#ffd9b8] text-ink" : "border-border"}`}
          >
            {titulo}
          </button>
        ))}
      </div>
      {lista.length === 0 ? (
        <p className="m-0 border border-border p-6 text-center text-[14px] text-text-muted">
          {tab === "pendientes" ? "No tienes devoluciones pendientes." : "Aún no has registrado devoluciones."}
        </p>
      ) : (
        lista.map((d) => <Fila key={d.id} d={d} alCambiar={alCambiar} />)
      )}
    </div>
  );
}
