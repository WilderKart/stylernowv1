"use client";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { useEnLinea } from "@/lib/hooks/use-en-linea";
import {
  LIMITES_PAGINA,
  type ClienteDirectorio,
  type ContactoFiltro,
  type FiltrosDirectorio,
  type OrdenDirectorio,
  type UltimaVisitaRango,
  type VisitasRango,
} from "@/lib/crm/directorio";
import { formatCOP } from "@/lib/utils";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { directorioClientes, etiquetasDirectorio } from "./directorio-actions";

const LETRAS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "Ñ", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];

const selectCls =
  "h-10 min-w-0 rounded-xl border border-border-subtle bg-surface px-3 text-[12.5px] text-text outline-none focus-visible:border-accent";

function iniciales(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "?") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

function fecha(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", year: "numeric" }) : null;
}

export function DirectorioCRM({ puedeExportar }: { puedeExportar: boolean }) {
  const enLinea = useEnLinea();
  const [visible, setVisible] = useState(false);

  const [busqueda, setBusqueda] = useState("");
  const [q, setQ] = useState("");
  const [letra, setLetra] = useState<string | null>(null);
  const [orden, setOrden] = useState<OrdenDirectorio | "">("");
  const [etiqueta, setEtiqueta] = useState("");
  const [soloVip, setSoloVip] = useState(false);
  const [ultimaVisita, setUltimaVisita] = useState<UltimaVisitaRango | "">("");
  const [visitas, setVisitas] = useState<VisitasRango | "">("");
  const [contacto, setContacto] = useState<ContactoFiltro | "">("");
  const [limite, setLimite] = useState<number>(12);
  const [pagina, setPagina] = useState(1);

  const [items, setItems] = useState<ClienteDirectorio[]>([]);
  const [total, setTotal] = useState(0);
  const [letras, setLetras] = useState<Record<string, number>>({});
  const [segmentos, setSegmentos] = useState<{ etiqueta: string; total: number }[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reintento, setReintento] = useState(0);
  const peticion = useRef(0);

  // El directorio solo se carga en pantallas ≥ md: en móvil sigue la lista compacta de siempre.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const f = () => setVisible(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);

  // Búsqueda progresiva: se consulta al servidor 300 ms después de la última tecla.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(busqueda.trim());
      setPagina(1);
    }, 300);
    return () => clearTimeout(t);
  }, [busqueda]);

  useEffect(() => {
    if (!visible) return;
    void etiquetasDirectorio().then((r) => r.ok && setSegmentos(r.data));
  }, [visible]);

  const filtros = useMemo<FiltrosDirectorio>(
    () => ({
      q: q || undefined,
      letra: letra ?? undefined,
      etiqueta: etiqueta || undefined,
      soloVip: soloVip || undefined,
      ultimaVisita: ultimaVisita || undefined,
      visitas: visitas || undefined,
      contacto: contacto || undefined,
      orden: orden || undefined,
    }),
    [q, letra, etiqueta, soloVip, ultimaVisita, visitas, contacto, orden]
  );

  const cargar = useCallback(async () => {
    const mia = ++peticion.current;
    setCargando(true);
    setError(null);
    const res = await directorioClientes({ ...filtros, offset: (pagina - 1) * limite, limite });
    if (mia !== peticion.current) return; // llegó una respuesta más nueva: esta se descarta
    setCargando(false);
    if (!res.ok) return setError(res.error);
    setItems(res.data.items);
    setTotal(res.data.total);
    setLetras(res.data.letras);
  }, [filtros, pagina, limite]);

  useEffect(() => {
    if (!visible) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga de datos del servidor al cambiar filtros
    void cargar();
  }, [cargar, visible, reintento]);

  const hayFiltros = !!(q || letra || etiqueta || soloVip || ultimaVisita || visitas || contacto || orden);
  const totalPaginas = Math.max(1, Math.ceil(total / limite));

  function cambiar<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPagina(1);
    };
  }

  function limpiar() {
    setBusqueda("");
    setQ("");
    setLetra(null);
    setOrden("");
    setEtiqueta("");
    setSoloVip(false);
    setUltimaVisita("");
    setVisitas("");
    setContacto("");
    setPagina(1);
  }

  const qsExport = useMemo(() => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (letra) p.set("letra", letra);
    if (etiqueta) p.set("etiqueta", etiqueta);
    if (soloVip) p.set("vip", "1");
    if (ultimaVisita) p.set("ultima", ultimaVisita);
    if (visitas) p.set("visitas", visitas);
    if (contacto) p.set("contacto", contacto);
    if (orden) p.set("orden", orden);
    return p.toString();
  }, [q, letra, etiqueta, soloVip, ultimaVisita, visitas, contacto, orden]);
  const hrefExport = (f: "csv" | "excel" | "pdf") => `/api/crm/exportar?formato=${f}${qsExport ? `&${qsExport}` : ""}`;

  const paginas = useMemo(() => {
    const out: (number | "…")[] = [];
    for (let i = 1; i <= totalPaginas; i++) {
      if (i === 1 || i === totalPaginas || Math.abs(i - pagina) <= 1) out.push(i);
      else if (out[out.length - 1] !== "…") out.push("…");
    }
    return out;
  }, [pagina, totalPaginas]);

  return (
    <section className="hidden md:block" aria-label="Directorio de clientes">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-bold uppercase text-text">Clientes</h1>
          <p className="mt-1 text-[12.5px] text-text-muted" aria-live="polite">
            {cargando && items.length === 0 ? "Cargando…" : `${total.toLocaleString("es-CO")} cliente${total === 1 ? "" : "s"}${hayFiltros ? " con estos filtros" : ""}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" asChild>
            <Link href="/panel/crm/segmentos">Segmentos</Link>
          </Button>
          {puedeExportar ? (
            <>
              <Button size="sm" variant="secondary" asChild>
                <a href={hrefExport("csv")}>CSV</a>
              </Button>
              <Button size="sm" variant="secondary" asChild>
                <a href={hrefExport("excel")}>Excel</a>
              </Button>
              <Button size="sm" variant="secondary" asChild>
                <a href={hrefExport("pdf")}>PDF</a>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {!enLinea ? (
        <p role="status" className="mb-4 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] font-semibold text-danger">
          Sin conexión — el directorio no se va a actualizar.
        </p>
      ) : null}

      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-border-subtle bg-surface p-4">
        <div className="relative">
          <input
            type="search"
            aria-label="Buscar cliente por nombre, teléfono o correo"
            placeholder="Buscar por nombre, teléfono o correo…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            maxLength={80}
            className="h-11 w-full rounded-xl border border-border-subtle bg-bg pl-3.5 pr-10 text-[13.5px] text-text outline-none placeholder:text-text-faint focus-visible:border-accent"
          />
          {busqueda ? (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onClick={() => setBusqueda("")}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-text-muted hover:bg-border-subtle"
            >
              ×
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          <select aria-label="Ordenar" value={orden} onChange={(e) => cambiar(setOrden)(e.target.value as OrdenDirectorio | "")} className={selectCls}>
            <option value="">{q ? "Orden: relevancia" : "Orden: nombre A–Z"}</option>
            <option value="nombre_asc">Nombre A–Z</option>
            <option value="nombre_desc">Nombre Z–A</option>
            <option value="recientes">Más recientes</option>
            <option value="antiguos">Más antiguos</option>
            <option value="ultima_visita">Última visita</option>
            <option value="mas_visitas">Más visitas</option>
          </select>
          <select aria-label="Segmento" value={etiqueta} onChange={(e) => cambiar(setEtiqueta)(e.target.value)} className={selectCls}>
            <option value="">Todos los segmentos</option>
            {segmentos.map((s) => (
              <option key={s.etiqueta} value={s.etiqueta}>
                {s.etiqueta} ({s.total})
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-pressed={soloVip}
            onClick={() => cambiar(setSoloVip)(!soloVip)}
            className={`h-10 rounded-xl border px-3.5 text-[12.5px] font-bold ${soloVip ? "border-accent bg-accent-soft text-accent" : "border-border-subtle bg-surface text-text-muted"}`}
          >
            Solo VIP
          </button>
          <select aria-label="Última visita" value={ultimaVisita} onChange={(e) => cambiar(setUltimaVisita)(e.target.value as UltimaVisitaRango | "")} className={selectCls}>
            <option value="">Última visita: cualquiera</option>
            <option value="7d">Últimos 7 días</option>
            <option value="30d">Últimos 30 días</option>
            <option value="90d">Últimos 90 días</option>
            <option value="180d">Últimos 180 días</option>
            <option value="mas180d">Hace más de 180 días</option>
          </select>
          <select aria-label="Número de visitas" value={visitas} onChange={(e) => cambiar(setVisitas)(e.target.value as VisitasRango | "")} className={selectCls}>
            <option value="">Visitas: cualquiera</option>
            <option value="0">Sin visitas completadas</option>
            <option value="1">1 visita</option>
            <option value="2-5">2 a 5</option>
            <option value="6-10">6 a 10</option>
            <option value="11+">Más de 10</option>
          </select>
          <select aria-label="Contacto" value={contacto} onChange={(e) => cambiar(setContacto)(e.target.value as ContactoFiltro | "")} className={selectCls}>
            <option value="">Contacto: todos</option>
            <option value="telefono">Con teléfono</option>
            <option value="email">Con correo</option>
            <option value="sin">Sin datos de contacto</option>
          </select>
          <button
            type="button"
            onClick={limpiar}
            disabled={!hayFiltros}
            className="h-10 rounded-xl border border-border-subtle px-3.5 text-[12.5px] font-bold text-text-muted enabled:hover:border-accent/40 disabled:opacity-40"
          >
            Limpiar filtros
          </button>
        </div>

        <nav aria-label="Índice alfabético" className="flex flex-wrap gap-1">
          <button
            type="button"
            aria-pressed={letra === null}
            onClick={() => cambiar(setLetra)(null)}
            className={`h-8 rounded-lg px-2.5 text-[12px] font-bold ${letra === null ? "bg-accent text-ink" : "text-text-muted hover:bg-border-subtle"}`}
          >
            Todos
          </button>
          {LETRAS.map((l) => {
            const n = letras[l] ?? 0;
            const activa = letra === l;
            return (
              <button
                key={l}
                type="button"
                aria-pressed={activa}
                aria-label={`Clientes con inicial ${l}: ${n}`}
                disabled={n === 0 && !activa}
                onClick={() => cambiar(setLetra)(activa ? null : l)}
                title={`${n} cliente${n === 1 ? "" : "s"}`}
                className={`h-8 min-w-8 rounded-lg px-1.5 text-[12px] font-bold ${
                  activa ? "bg-accent text-ink" : n === 0 ? "text-text-faint/50" : "text-text hover:bg-border-subtle"
                }`}
              >
                {l}
              </button>
            );
          })}
        </nav>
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
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true">
          {Array.from({ length: Math.min(limite, 8) }).map((_, i) => (
            <li key={i} className="h-[190px] animate-pulse rounded-2xl border border-border-subtle bg-surface" />
          ))}
        </ul>
      ) : !error && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-14 text-center">
          <p className="text-[14px] font-bold text-text">{hayFiltros ? "Ningún cliente coincide con estos filtros." : "Todavía no tienes clientes."}</p>
          <p className="mt-1 text-[12.5px] text-text-muted">
            {hayFiltros ? "Prueba con otra búsqueda o quita algún filtro." : "Aparecerán aquí cuando reserven contigo."}
          </p>
          {hayFiltros ? (
            <Button size="sm" variant="secondary" className="mt-4" onClick={limpiar}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className={`grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4 ${cargando ? "opacity-60 transition-opacity" : ""}`} aria-busy={cargando}>
          {items.map((c) => (
            <li key={c.clienteId}>
              <Link
                href={`/panel/crm/${c.clienteId}`}
                className="flex h-full flex-col gap-3 rounded-2xl border border-border-subtle bg-surface p-4 transition-colors hover:border-accent/50 focus-visible:border-accent"
              >
                <div className="flex items-center gap-3">
                  {c.fotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.fotoUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" loading="lazy" />
                  ) : (
                    <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent">
                      {iniciales(c.nombre)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-text" title={c.nombre}>
                      {c.nombre}
                    </p>
                    <p className="truncate text-[12px] text-text-muted">{c.telefono || "Sin teléfono"}</p>
                  </div>
                </div>
                {c.email ? <p className="truncate text-[12px] text-text-faint" title={c.email}>{c.email}</p> : null}
                <div className="flex flex-wrap gap-1.5">
                  {c.esVip ? <Badge tone="accent">VIP</Badge> : null}
                  {c.etiquetas.filter((e) => e !== "VIP").slice(0, 2).map((e) => (
                    <Badge key={e} tone="neutral">
                      {e}
                    </Badge>
                  ))}
                </div>
                <div className="mt-auto flex items-end justify-between gap-2 border-t border-border-subtle pt-3">
                  <div className="min-w-0 text-[12px] text-text-muted">
                    <p>
                      {c.visitas} visita{c.visitas === 1 ? "" : "s"}
                    </p>
                    <p className="text-text-faint">{fecha(c.ultimaVisita) ? `Última: ${fecha(c.ultimaVisita)}` : "Sin visitas"}</p>
                  </div>
                  <p className="shrink-0 text-[13px] font-bold text-text">{formatCOP(c.ltv)}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {total > 0 ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-[12.5px] text-text-muted">
            <span>
              Mostrando {(pagina - 1) * limite + 1}–{Math.min(pagina * limite, total)} de {total.toLocaleString("es-CO")}
            </span>
            <label className="flex items-center gap-2">
              Por página
              <select
                aria-label="Clientes por página"
                value={limite}
                onChange={(e) => {
                  setLimite(Number(e.target.value));
                  setPagina(1);
                }}
                className={selectCls}
              >
                {LIMITES_PAGINA.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <nav aria-label="Paginación" className="flex items-center gap-1">
            <Button size="sm" variant="secondary" disabled={pagina <= 1 || cargando} onClick={() => setPagina((p) => p - 1)}>
              Anterior
            </Button>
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
                  className={`h-9 min-w-9 rounded-lg px-2 text-[12.5px] font-bold ${p === pagina ? "bg-accent text-ink" : "text-text hover:bg-border-subtle"}`}
                >
                  {p}
                </button>
              )
            )}
            <Button size="sm" variant="secondary" disabled={pagina >= totalPaginas || cargando} onClick={() => setPagina((p) => p + 1)}>
              Siguiente
            </Button>
          </nav>
        </div>
      ) : null}
    </section>
  );
}
