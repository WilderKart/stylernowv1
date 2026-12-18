"use client";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { formatCOP } from "@/lib/utils";
import { useState } from "react";
import {
  obtenerIngresosPeriodo,
  obtenerRankingStaffPeriodo,
  reportarResena,
  responderResena,
  type FuncionesReportes,
  type HorarioMuerto,
  type PuntoIngreso,
  type RankingStaffReporte,
  type ResenaRecibida,
  type ServicioTop,
} from "./actions";

const POSICION_ETIQUETA: Record<string, string> = {
  TOP_10: "Entre los mejores de tu ciudad (Top 10%)",
  TOP_25: "Bien posicionado en tu ciudad (Top 25%)",
  TOP_50: "En la mitad superior de tu ciudad",
  RESTO: "Con espacio para mejorar tu posición",
  SIN_DATOS: "Todavía no hay suficientes datos para calcularlo",
};

const DIA_SEMANA_ETIQUETA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

function formatearHora(hora: string) {
  const [h, m] = hora.split(":");
  return `${h}:${m}`;
}

export function VistaReportes({
  negocioId,
  sedeIdFijo,
  sedeIdInicial,
  sedes,
  funciones,
  ingresosIniciales,
  serviciosIniciales,
  rankingInicial,
  resenasIniciales,
  posicionMarketplace,
  horariosMuertos,
}: {
  negocioId: string;
  sedeIdFijo: string | null;
  sedeIdInicial: string | null;
  funciones: FuncionesReportes;
  sedes: { id: string; nombre: string }[] | null;
  ingresosIniciales: PuntoIngreso[];
  serviciosIniciales: ServicioTop[];
  rankingInicial: RankingStaffReporte[];
  resenasIniciales: ResenaRecibida[];
  posicionMarketplace: string | null;
  horariosMuertos: HorarioMuerto[];
}) {
  const [sedeId, setSedeId] = useState<string>(sedeIdFijo ?? sedeIdInicial ?? "");
  const [agrupacion, setAgrupacion] = useState<"semana" | "mes">("semana");
  const [ingresos, setIngresos] = useState(ingresosIniciales);
  const [ranking, setRanking] = useState(rankingInicial);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onCambiarFiltro(nuevaSede: string, nuevaAgrupacion: "semana" | "mes") {
    setSedeId(nuevaSede);
    setAgrupacion(nuevaAgrupacion);
    setCargando(true);
    setError(null);
    const [resIngresos, resRanking] = await Promise.all([
      obtenerIngresosPeriodo({ negocioId, sedeId: nuevaSede || undefined, agrupacion: nuevaAgrupacion }),
      obtenerRankingStaffPeriodo({ negocioId, sedeId: nuevaSede || undefined }),
    ]);
    setCargando(false);
    if (!resIngresos.ok) return setError(resIngresos.error);
    setIngresos(resIngresos.data);
    if (resRanking.ok) setRanking(resRanking.data);
  }

  const maxIngreso = Math.max(1, ...ingresos.map((p) => p.ingresos));
  // Essential (sin `periodo`) exporta solo el día: no se envía agrupación (el servidor la rechazaría).
  const paramsExport = `${funciones.periodo ? `&agrupacion=${agrupacion}` : ""}${sedeId ? `&sedeId=${sedeId}` : ""}`;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-8 sm:px-10 lg:max-w-6xl 2xl:max-w-[1400px]">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[22px] font-bold uppercase text-text">Reportes</h1>
        <div className="flex gap-2">
          {sedes && sedes.length > 1 ? (
            <select
              value={sedeId}
              onChange={(e) => onCambiarFiltro(e.target.value, agrupacion)}
              className="h-9 rounded-lg border border-border bg-bg px-2 text-[12px] text-text outline-none"
            >
              {funciones.consolidado ? <option value="">Todas las sedes</option> : null}
              {sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          ) : null}
          {funciones.periodo ? (
          <div className="flex gap-1 rounded-none border border-border p-1">
            <button
              type="button"
              onClick={() => onCambiarFiltro(sedeId, "semana")}
              className={`rounded-none px-3 py-1 text-[11.5px] font-bold ${agrupacion === "semana" ? "bg-accent text-ink" : "text-text-muted"}`}
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => onCambiarFiltro(sedeId, "mes")}
              className={`rounded-none px-3 py-1 text-[11.5px] font-bold ${agrupacion === "mes" ? "bg-accent text-ink" : "text-text-muted"}`}
            >
              Mes
            </button>
          </div>
          ) : (
            <span className="text-[11.5px] font-bold text-text-muted">Del día</span>
          )}
        </div>
      </div>

      {error ? <p className="mb-4 text-[12.5px] font-semibold text-danger">{error}</p> : null}

      {posicionMarketplace ? (
        <section className="mb-8 rounded-2xl border border-border-subtle bg-surface p-4">
          <h2 className="font-display mb-1.5 text-[13px] font-bold uppercase text-text">Tu posición en el Marketplace</h2>
          <p className="text-[12.5px] text-text-muted">{POSICION_ETIQUETA[posicionMarketplace] ?? posicionMarketplace}</p>
          <p className="mt-1.5 text-[10.5px] text-text-faint">
            Comparado con negocios similares en tu ciudad. Por diseño, nunca mostramos un puntaje exacto ni la posición de otros negocios.
          </p>
        </section>
      ) : null}

      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-display text-[13px] font-bold uppercase text-text">Ingresos por {agrupacion}</h2>
          <div className="flex gap-2">
            <a
              href={`/api/reportes/exportar?negocioId=${negocioId}&formato=excel${paramsExport}`}
              className="rounded-none border border-border px-3 py-1.5 text-[10.5px] font-bold uppercase text-text-muted hover:border-accent/40"
            >
              Excel
            </a>
            <a
              href={`/api/reportes/exportar?negocioId=${negocioId}&formato=pdf${paramsExport}`}
              className="rounded-none border border-border px-3 py-1.5 text-[10.5px] font-bold uppercase text-text-muted hover:border-accent/40"
            >
              PDF
            </a>
          </div>
        </div>
        {cargando ? (
          <div className="h-40 animate-pulse rounded-2xl border border-border-subtle bg-surface" />
        ) : ingresos.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[12.5px] text-text-faint">
            Todavía no hay Reservas completadas en este periodo.
          </p>
        ) : (
          <div className="flex items-end gap-1.5 overflow-x-auto rounded-2xl border border-border-subtle bg-surface p-4" style={{ height: 180 }}>
            {ingresos.map((p) => (
              <div key={p.periodo} className="flex min-w-[36px] flex-1 flex-col items-center gap-1" title={`${formatCOP(p.ingresos)} · ${p.citasCompletadas} citas`}>
                <div
                  className="w-full rounded-t-md bg-accent"
                  style={{ height: `${Math.max(4, (p.ingresos / maxIngreso) * 120)}px` }}
                />
                <p className="text-[9px] text-text-faint">{new Date(`${p.periodo}T12:00:00`).toLocaleDateString("es-CO", { day: "numeric", month: "short" })}</p>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[11.5px] text-text-faint">
          Total del periodo: {formatCOP(ingresos.reduce((a, p) => a + p.ingresos, 0))}
        </p>
      </section>

      <section className="mb-8">
        <h2 className="font-display mb-3 text-[13px] font-bold uppercase text-text">Servicios más vendidos</h2>
        {serviciosIniciales.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[12.5px] text-text-faint">
            Todavía no hay Servicios completados.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {serviciosIniciales.map((s, i) => (
              <li key={s.servicioId} className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-bold text-text-muted">{i + 1}</span>
                  <div>
                    <p className="text-[13px] font-semibold text-text">{s.nombre}</p>
                    <p className="text-[11px] text-text-faint">{s.vecesVendido} veces</p>
                  </div>
                </div>
                <p className="text-[12.5px] font-bold text-text">{formatCOP(s.ingresos)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-8">
        <h2 className="font-display mb-3 text-[13px] font-bold uppercase text-text">Ranking de Staff</h2>
        {ranking.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[12.5px] text-text-faint">
            Sin comisiones generadas todavía en este periodo.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {ranking.map((r, i) => (
              <li key={r.vinculoId} className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-bold text-text-muted">{i + 1}</span>
                  <div>
                    <p className="text-[13px] font-semibold text-text">{r.nombre}</p>
                    <p className="text-[11px] text-text-faint">
                      {r.reservasCompletadas} reservas{r.sedeNombre ? ` · ${r.sedeNombre}` : ""}
                    </p>
                  </div>
                </div>
                <p className="text-[12.5px] font-bold text-text">{formatCOP(r.comisionGenerada)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {horariosMuertos.length > 0 ? (
        <section className="mb-8">
          <h2 className="font-display mb-1 text-[13px] font-bold uppercase text-text">Horarios con baja ocupación</h2>
          <p className="mb-3 text-[11px] text-text-faint">
            Franjas de las últimas 8 semanas con menos del 30% de ocupación real sobre tu disponibilidad configurada — cálculo estadístico, sin IA generativa.
          </p>
          <ul className="flex flex-col gap-2">
            {horariosMuertos.map((h) => (
              <li key={`${h.vinculoId}-${h.diaSemana}-${h.horaInicio}`} className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-3.5">
                <div>
                  <p className="text-[13px] font-semibold text-text">
                    {h.staffNombre} · {DIA_SEMANA_ETIQUETA[h.diaSemana]} {formatearHora(h.horaInicio)}–{formatearHora(h.horaFin)}
                  </p>
                  <p className="text-[11px] text-text-faint">
                    {h.sedeNombre} · {h.horasReservadas}h reservadas de {h.horasDisponibles}h disponibles
                  </p>
                </div>
                <Badge tone="accent">{h.ocupacionPct}% ocupado</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <SeccionResenas resenasIniciales={resenasIniciales} />
    </main>
  );
}

function SeccionResenas({ resenasIniciales }: { resenasIniciales: ResenaRecibida[] }) {
  const [resenas, setResenas] = useState(resenasIniciales);
  const [respondiendo, setRespondiendo] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onResponder(resenaId: string) {
    if (!texto.trim()) return;
    setGuardando(true);
    setError(null);
    const res = await responderResena(resenaId, texto);
    setGuardando(false);
    if (!res.ok) return setError(res.error);
    setResenas((prev) => prev.map((r) => (r.id === resenaId ? { ...r, respuestaNegocio: texto.trim() } : r)));
    setRespondiendo(null);
    setTexto("");
  }

    const [reportandoId, setReportandoId] = useState<string | null>(null);
  const [motivoReporte, setMotivoReporte] = useState("");

  async function onReportar(resenaId: string) {
    setReportandoId(resenaId);
    setMotivoReporte("");
    setError(null);
  }

  async function confirmarReporte() {
    if (!reportandoId || !motivoReporte.trim()) return;
    setGuardando(true);
    setError(null);
    const res = await reportarResena(reportandoId, motivoReporte.trim());
    setGuardando(false);
    if (!res.ok) return setError(res.error);
    setResenas((prev) => prev.filter((r) => r.id !== reportandoId));
    setReportandoId(null);
    setMotivoReporte("");
  }

  return (
    <section>
      <h2 className="font-display mb-3 text-[13px] font-bold uppercase text-text">Reseñas recibidas</h2>
      {error ? <p className="mb-3 text-[12.5px] font-semibold text-danger">{error}</p> : null}
      {resenas.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[12.5px] text-text-faint">
          Todavía no recibiste ninguna reseña.
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {resenas.map((r) => (
            <li key={r.id} className="rounded-2xl border border-border-subtle bg-surface p-3.5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] font-semibold text-text">{r.clienteNombre}</p>
                <Badge tone="accent">{"★".repeat(r.calificacion)}</Badge>
              </div>
              {r.comentario ? <p className="mt-1.5 text-[12.5px] text-text-muted">{r.comentario}</p> : null}
              {r.respuestaNegocio ? (
                <div className="mt-2 rounded-xl bg-surface-2 p-2.5">
                  <p className="text-[10.5px] font-bold uppercase tracking-wide text-text-faint">Tu respuesta</p>
                  <p className="mt-0.5 text-[12px] text-text">{r.respuestaNegocio}</p>
                </div>
              ) : respondiendo === r.id ? (
                <div className="mt-2 flex flex-col gap-2">
                  <textarea
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    placeholder="Escribe tu respuesta pública..."
                    className="min-h-[70px] rounded-xl border border-border bg-bg p-2.5 text-[12.5px] text-text outline-none focus:border-accent/60"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" loading={guardando} disabled={!texto.trim()} onClick={() => onResponder(r.id)}>
                      Publicar respuesta
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRespondiendo(null)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setRespondiendo(r.id);
                      setTexto("");
                    }}
                    className="text-[11.5px] font-semibold text-accent"
                  >
                    Responder públicamente
                  </button>
                  <button type="button" onClick={() => onReportar(r.id)} className="text-[11.5px] font-semibold text-text-faint">
                    Reportar
                  </button>
                </div>
              )}
              {reportandoId === r.id ? (
                <div className="mt-2 flex flex-col gap-2">
                  <textarea
                    value={motivoReporte}
                    onChange={(e) => setMotivoReporte(e.target.value)}
                    placeholder="Cu?ntanos el motivo del reporte..."
                    className="min-h-[70px] rounded-xl border border-border bg-bg p-2.5 text-[12.5px] text-text outline-none focus:border-accent/60"
                    maxLength={500}
                  />
                  <div className="flex gap-2">
                    <Button size="sm" variant="danger" loading={guardando} disabled={!motivoReporte.trim()} onClick={confirmarReporte}>Enviar reporte</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setReportandoId(null); setMotivoReporte(""); }}>Cancelar</Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
