"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { hora } from "@/lib/formato";
import { DialogoWhatsApp } from "@/components/whatsapp-manual/dialogo-whatsapp";
import { listarContactosDeReservas } from "@/app/panel/whatsapp-manual/actions";
import { situacionDeContacto, tipoSugerido, ETIQUETA_ESTADO_CONTACTO, type SituacionContacto, type ContactoResumen } from "@/lib/whatsapp-manual/reglas";
import { INFO_TIPOS } from "@/lib/whatsapp-manual/plantillas";
import type { CitaAgenda } from "./actions";

/**
 * Vista «Por contactar» de la agenda: las citas del día seleccionado con su situación de contacto. Reutiliza las citas que la agenda ya
 * cargó (no consulta de nuevo la agenda) y solo añade los registros manuales de contacto. No envía nada ni cambia ninguna reserva.
 */

const ETIQUETA_SITUACION: Record<SituacionContacto, string> = {
  NO_APLICA: "",
  PENDIENTE: "Pendiente de contacto",
  CONTACTADO: "Contacto realizado",
  NO_SE_PUDO: "No se pudo contactar",
};
const TONO_SITUACION: Record<SituacionContacto, "neutral" | "accent" | "success" | "danger"> = {
  NO_APLICA: "neutral",
  PENDIENTE: "accent",
  CONTACTADO: "success",
  NO_SE_PUDO: "danger",
};

type RegistroContacto = ContactoResumen & { reservaId: string; dia: string };

export function PorContactar({ citas, staff }: { citas: CitaAgenda[]; staff: { staffId: string; nombre: string }[] }) {
  const [registros, setRegistros] = useState<RegistroContacto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [abierta, setAbierta] = useState<CitaAgenda | null>(null);
  const [version, setVersion] = useState(0);

  const ordenadas = useMemo(() => [...citas].sort((a, b) => a.horaInicio.localeCompare(b.horaInicio)), [citas]);
  const clave = useMemo(() => ordenadas.map((c) => c.id).join(","), [ordenadas]);

  useEffect(() => {
    let activo = true;
    const ids = clave ? clave.split(",") : [];
    void listarContactosDeReservas(ids).then((r) => {
      if (!activo) return;
      if (r.ok) {
        setRegistros(r.data.map((x) => ({ reservaId: x.reservaId, motivo: x.motivo, estado: x.estado, dia: x.dia })));
        setError(null);
      } else {
        setError(r.error);
      }
    });
    return () => {
      activo = false;
    };
  }, [clave, version]);

  const porReserva = useMemo(() => {
    const m = new Map<string, RegistroContacto[]>();
    for (const r of registros) m.set(r.reservaId, [...(m.get(r.reservaId) ?? []), r]);
    return m;
  }, [registros]);

  const filas = ordenadas.map((c) => {
    const regs = porReserva.get(c.id) ?? [];
    return { cita: c, regs, situacion: situacionDeContacto(c.estado, regs) };
  });
  const pendientes = filas.filter((f) => f.situacion === "PENDIENTE" || f.situacion === "NO_SE_PUDO").length;
  const visibles = soloPendientes ? filas.filter((f) => f.situacion === "PENDIENTE" || f.situacion === "NO_SE_PUDO") : filas;
  const nombreStaff = (id: string | null) => staff.find((s) => s.staffId === id)?.nombre ?? null;

  return (
    <section aria-label="Citas por contactar" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-text-muted">
          {filas.length === 0
            ? "No hay citas para este día."
            : `${pendientes} de ${filas.length} citas pendientes de contacto. Abrir WhatsApp no envía nada: tú lo envías y luego anotas el resultado.`}
        </p>
        {filas.length > 0 ? (
          <Button size="sm" variant={soloPendientes ? "primary" : "secondary"} aria-pressed={soloPendientes} onClick={() => setSoloPendientes((v) => !v)}>
            {soloPendientes ? "Mostrar todas" : "Solo pendientes"}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-[12px] font-semibold text-danger">
          {error}
        </p>
      ) : null}

      <ul className="flex flex-col gap-2">
        {visibles.map(({ cita, regs, situacion }) => {
          const ultimo = [...regs].sort((a, b) => b.dia.localeCompare(a.dia))[0];
          return (
            <li key={cita.id} className="flex flex-wrap items-center justify-between gap-3 border-2 border-border p-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-bold text-text">
                  {hora(cita.horaInicio)} · {cita.clienteNombre}
                </p>
                <p className="text-[12px] text-text-muted">
                  {cita.servicios || "Servicio"}
                  {nombreStaff(cita.staffId) ? ` · ${nombreStaff(cita.staffId)}` : ""}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {situacion !== "NO_APLICA" ? <Badge tone={TONO_SITUACION[situacion]}>{ETIQUETA_SITUACION[situacion]}</Badge> : <Badge tone="neutral">{cita.estado}</Badge>}
                  {ultimo ? (
                    <span className="text-[11px] text-text-faint">
                      {INFO_TIPOS[ultimo.motivo].etiqueta}: {ETIQUETA_ESTADO_CONTACTO[ultimo.estado]}
                    </span>
                  ) : null}
                  {!cita.clienteTelefono ? <span className="text-[11px] font-semibold text-danger">Sin teléfono</span> : null}
                </div>
              </div>
              <Button size="sm" variant={situacion === "PENDIENTE" ? "primary" : "secondary"} onClick={() => setAbierta(cita)}>
                WhatsApp
              </Button>
            </li>
          );
        })}
      </ul>

      {abierta ? (
        <DialogoWhatsApp
          contexto={{ reservaId: abierta.id }}
          tipoInicial={tipoSugerido(abierta.estado)}
          clienteNombre={abierta.clienteNombre}
          onCerrar={() => setAbierta(null)}
          onRegistrado={() => setVersion((v) => v + 1)}
        />
      ) : null}
    </section>
  );
}
