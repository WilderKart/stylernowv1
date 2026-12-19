"use client";

import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, LayoutGrid, List, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listarStaff, type FiltroStaff, type StaffItem } from "./actions";
import type { AutorizacionStaff } from "./lista-staff";
import { FilaStaff, TarjetaStaff } from "./tarjeta-staff";

const LIMITES = [8, 12, 16, 24] as const;

const selectCls =
  "h-11 min-w-0 rounded-xl border border-border-subtle bg-surface px-3.5 text-[13.5px] font-semibold text-text outline-none focus-visible:border-accent";

/**
 * Columnas según el tamaño del EQUIPO (no de los resultados filtrados), siempre acotadas por el ancho real del
 * contenedor: si no cabe una columna más con tarjetas legibles, se queda la distribución de menor densidad.
 *  · 1–8 profesionales: 2 columnas (tarjetas grandes)
 *  · 9–12: hasta 3 · 13 o más: hasta 4
 */
export function clasesCuadricula(totalEquipo: number) {
  if (totalEquipo <= 8) return "grid-cols-1 @[56rem]:grid-cols-2";
  if (totalEquipo <= 12) return "grid-cols-1 @[40rem]:grid-cols-2 @[72rem]:grid-cols-3";
  return "grid-cols-1 @[40rem]:grid-cols-2 @[72rem]:grid-cols-3 @[82rem]:grid-cols-4";
}

export function DirectorioStaffEscritorio({
  negocioId,
  sedeIdFijo,
  sedes,
  profesiones,
  totalEquipo,
  autorizaciones,
}: {
  negocioId: string;
  sedeIdFijo: string | null;
  sedes: { id: string; nombre: string }[];
  profesiones: string[];
  /** Total del equipo sin filtros: decide la densidad de la cuadrícula. */
  totalEquipo: number;
  autorizaciones: Record<string, AutorizacionStaff>;
  puedeContratarAdicionales?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const [vista, setVista] = useState<"cuadricula" | "lista">("cuadricula");
  const [busquedaInput, setBusquedaInput] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [estado, setEstado] = useState<NonNullable<FiltroStaff["estado"]>>("TODOS");
  const [esGuardian, setEsGuardian] = useState<"TODOS" | "SI" | "NO">("TODOS");
  const [sedeId, setSedeId] = useState("");
  const [profesion, setProfesion] = useState("");
  const [orden, setOrden] = useState<NonNullable<FiltroStaff["orden"]>>("nombre_asc");
  const [limite, setLimite] = useState<number>(totalEquipo <= 8 ? 8 : 12);
  const [pagina, setPagina] = useState(1);

  const [items, setItems] = useState<StaffItem[]>([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reintento, setReintento] = useState(0);
  const peticion = useRef(0);

  // Solo se carga en pantallas ≥ md; en móvil sigue la lista de siempre.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const f = () => setVisible(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setBusqueda(busquedaInput.trim());
      setPagina(1);
    }, 300);
    return () => clearTimeout(t);
  }, [busquedaInput]);

  const cargar = useCallback(async () => {
    const mia = ++peticion.current;
    setCargando(true);
    setError(null);
    const res = await listarStaff({
      negocioId,
      busqueda: busqueda || undefined,
      estado,
      esGuardian: esGuardian === "TODOS" ? undefined : esGuardian === "SI",
      sedeId: sedeIdFijo ?? (sedeId || undefined),
      profesion: profesion || undefined,
      orden,
      offset: (pagina - 1) * limite,
      limite,
    });
    if (mia !== peticion.current) return; // llegó una respuesta más nueva
    setCargando(false);
    if (!res.ok) return setError(res.error);
    setItems(res.data.items);
    setTotal(res.data.total);
  }, [negocioId, busqueda, estado, esGuardian, sedeId, sedeIdFijo, profesion, orden, pagina, limite]);

  useEffect(() => {
    if (!visible) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga de datos del servidor al cambiar filtros
    void cargar();
  }, [cargar, visible, reintento]);

  const hayFiltros = !!(busqueda || estado !== "TODOS" || esGuardian !== "TODOS" || sedeId || profesion || orden !== "nombre_asc");
  const totalPaginas = Math.max(1, Math.ceil(total / limite));

  function cambiar<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPagina(1);
    };
  }

  function limpiar() {
    setBusquedaInput("");
    setBusqueda("");
    setEstado("TODOS");
    setEsGuardian("TODOS");
    setSedeId("");
    setProfesion("");
    setOrden("nombre_asc");
    setPagina(1);
  }

  const paginas = useMemo(() => {
    const out: (number | "…")[] = [];
    for (let i = 1; i <= totalPaginas; i++) {
      if (i === 1 || i === totalPaginas || Math.abs(i - pagina) <= 1) out.push(i);
      else if (out[out.length - 1] !== "…") out.push("…");
    }
    return out;
  }, [pagina, totalPaginas]);

  return (
    <section className="@container hidden md:block" aria-label="Equipo de profesionales">
      <div className="mb-5 rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-sm">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-text-muted" aria-hidden />
          <input
            type="search"
            aria-label="Buscar por nombre, profesión o correo"
            placeholder="Buscar por nombre, profesión o correo…"
            value={busquedaInput}
            onChange={(e) => setBusquedaInput(e.target.value)}
            maxLength={80}
            className="h-12 w-full rounded-xl border-2 border-border-subtle bg-bg pl-11 pr-11 text-[15px] text-text outline-none [appearance:none] placeholder:text-text-faint focus:border-accent [&::-webkit-search-cancel-button]:hidden"
          />
          {busquedaInput ? (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onClick={() => setBusquedaInput("")}
              className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-text-muted hover:bg-border-subtle"
            >
              <X className="h-[18px] w-[18px]" aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <select aria-label="Estado" value={estado} onChange={(e) => cambiar(setEstado)(e.target.value as typeof estado)} className={selectCls}>
            <option value="TODOS">Todos los estados</option>
            <option value="ACTIVO">Activo</option>
            <option value="SUSPENDIDO">Suspendido</option>
            <option value="RETIRADO">Retirado</option>
          </select>
          <select aria-label="Perfil Guardian" value={esGuardian} onChange={(e) => cambiar(setEsGuardian)(e.target.value as typeof esGuardian)} className={selectCls}>
            <option value="TODOS">Guardian y no Guardian</option>
            <option value="SI">Solo Guardian</option>
            <option value="NO">Sin perfil Guardian</option>
          </select>
          {!sedeIdFijo && sedes.length > 0 ? (
            <select aria-label="Sede" value={sedeId} onChange={(e) => cambiar(setSedeId)(e.target.value)} className={selectCls}>
              <option value="">Todas las sedes</option>
              {sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          ) : null}
          <select aria-label="Profesión" value={profesion} onChange={(e) => cambiar(setProfesion)(e.target.value)} className={selectCls}>
            <option value="">Todas las profesiones</option>
            {profesiones.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select aria-label="Ordenar" value={orden} onChange={(e) => cambiar(setOrden)(e.target.value as typeof orden)} className={selectCls}>
            <option value="nombre_asc">Nombre A–Z</option>
            <option value="nombre_desc">Nombre Z–A</option>
            <option value="reciente">Más reciente</option>
            <option value="antiguo">Más antiguo</option>
          </select>

          <div className="ml-auto flex items-center gap-4 text-[13.5px]">
            <span className="text-text-muted">
              {total.toLocaleString("es-CO")} resultado{total === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              onClick={limpiar}
              disabled={!hayFiltros}
              className="flex items-center gap-1.5 font-semibold text-accent enabled:hover:underline disabled:opacity-40"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Limpiar filtros
            </button>
            <div className="flex gap-1.5" role="group" aria-label="Tipo de vista">
              {(
                [
                  ["cuadricula", LayoutGrid, "Vista de cuadrícula"],
                  ["lista", List, "Vista de lista"],
                ] as const
              ).map(([v, Icono, etiqueta]) => (
                <button
                  key={v}
                  type="button"
                  aria-label={etiqueta}
                  aria-pressed={vista === v}
                  onClick={() => setVista(v)}
                  className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
                    vista === v ? "border-accent bg-accent-soft text-accent" : "border-border-subtle bg-surface text-text-muted hover:border-accent/50"
                  }`}
                >
                  <Icono className="h-5 w-5" aria-hidden />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {error ? (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3">
          <p className="text-[12.5px] font-semibold text-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={() => setReintento((n) => n + 1)}>
            Reintentar
          </Button>
        </div>
      ) : null}

      {cargando && items.length === 0 ? (
        <ul className={`grid gap-4 ${vista === "lista" ? "grid-cols-1" : clasesCuadricula(totalEquipo)}`} aria-busy="true">
          {Array.from({ length: Math.min(limite, 4) }).map((_, i) => (
            <li key={i} className={`animate-pulse rounded-3xl border border-border-subtle bg-surface ${vista === "lista" ? "h-[84px]" : "h-[300px]"}`} />
          ))}
        </ul>
      ) : !error && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-14 text-center">
          <p className="text-[14px] font-bold text-text">{hayFiltros ? "Ningún profesional coincide con estos filtros." : "Todavía no tienes personas en el equipo."}</p>
          <p className="mt-1 text-[12.5px] text-text-muted">{hayFiltros ? "Prueba con otra búsqueda o quita algún filtro." : "Invita a tu primer profesional para empezar."}</p>
          {hayFiltros ? (
            <Button size="sm" variant="secondary" className="mt-4" onClick={limpiar}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      ) : (
        <ul
          className={`grid gap-4 ${vista === "lista" ? "grid-cols-1" : clasesCuadricula(totalEquipo)} ${cargando ? "opacity-60 transition-opacity" : ""}`}
          aria-busy={cargando}
        >
          {items.map((s) => (
            <li key={s.vinculoId} className="min-w-0">
              {vista === "lista" ? <FilaStaff item={s} autorizacion={autorizaciones[s.staffId]} /> : <TarjetaStaff item={s} autorizacion={autorizaciones[s.staffId]} />}
            </li>
          ))}
        </ul>
      )}

      {total > 0 ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13.5px] text-text-muted">
            Mostrando {(pagina - 1) * limite + 1} – {Math.min(pagina * limite, total)} de {total.toLocaleString("es-CO")} resultado{total === 1 ? "" : "s"}
          </span>
          <nav aria-label="Paginación" className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Página anterior"
              disabled={pagina <= 1 || cargando}
              onClick={() => setPagina((p) => p - 1)}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text enabled:hover:border-accent/50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            {paginas.map((p, i) =>
              p === "…" ? (
                <span key={`e${i}`} className="px-1 text-text-faint">
                  …
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  aria-current={p === pagina ? "page" : undefined}
                  onClick={() => setPagina(p)}
                  className={`h-10 min-w-10 rounded-lg border px-2 text-[13.5px] font-semibold ${
                    p === pagina ? "border-accent bg-accent text-ink" : "border-border-subtle bg-surface text-text hover:border-accent/50"
                  }`}
                >
                  {p}
                </button>
              )
            )}
            <button
              type="button"
              aria-label="Página siguiente"
              disabled={pagina >= totalPaginas || cargando}
              onClick={() => setPagina((p) => p + 1)}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text enabled:hover:border-accent/50 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </nav>
          <label className="flex items-center gap-2.5 text-[13.5px] text-text-muted">
            Filas por página:
            <select
              aria-label="Profesionales por página"
              value={limite}
              onChange={(e) => {
                setLimite(Number(e.target.value));
                setPagina(1);
              }}
              className={selectCls}
            >
              {LIMITES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
    </section>
  );
}
