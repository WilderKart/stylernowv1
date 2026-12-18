"use client";

import { Button } from "@/components/ui/button";
import { useEnLinea } from "@/lib/hooks/use-en-linea";
import {
  LIMITES_PAGINA,
  type ClienteDirectorio,
  type ContactoFiltro,
  type EstadoFiltro,
  type FiltrosDirectorio,
  type OrdenDirectorio,
  type UltimaVisitaRango,
  type VisitasRango,
} from "@/lib/crm/directorio";
import { ArrowUpDown, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, File, FileSpreadsheet, FileText, Mail, Phone, RefreshCw, Search, SlidersHorizontal, Star, Users, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { directorioClientes, etiquetasDirectorio } from "./directorio-actions";

const LETRAS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "Ñ", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];

const selectCls =
  "h-11 min-w-0 rounded-xl border border-border-subtle bg-surface px-3.5 text-[13.5px] font-semibold text-text outline-none focus-visible:border-accent";

function iniciales(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "?") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

function fecha(iso: string | null) {
  if (!iso) return null;
  const p = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "short", year: "numeric" }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value.replace(".", "") ?? "";
  return `${g("day")} ${g("month")} ${g("year")}`;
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
  const [estado, setEstado] = useState<EstadoFiltro | "">("");
  const [masFiltros, setMasFiltros] = useState(false);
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
      estado: estado || undefined,
      orden: orden || undefined,
    }),
    [q, letra, etiqueta, soloVip, ultimaVisita, visitas, contacto, estado, orden]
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

  const hayFiltros = !!(q || letra || etiqueta || soloVip || ultimaVisita || visitas || contacto || estado || orden);
  const filtrosExtra = [ultimaVisita, visitas, contacto].filter(Boolean).length;
  const descripcionOrden =
    ({ nombre_asc: "Orden alfabético (A – Z)", nombre_desc: "Orden alfabético (Z – A)", recientes: "Más recientes", antiguos: "Más antiguos", ultima_visita: "Por última visita", mas_visitas: "Por número de visitas" } as Record<string, string>)[orden] ??
    (q ? "Por relevancia" : "Orden alfabético (A – Z)");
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
    setEstado("");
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
    if (estado) p.set("estado", estado);
    if (orden) p.set("orden", orden);
    return p.toString();
  }, [q, letra, etiqueta, soloVip, ultimaVisita, visitas, contacto, estado, orden]);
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
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[34px] font-bold leading-none text-text">Clientes</h1>
          <p className="mt-2 text-[14px] text-text-muted" aria-live="polite">
            {cargando && items.length === 0
              ? "Cargando…"
              : `${total.toLocaleString("es-CO")} cliente${total === 1 ? "" : "s"} · ${descripcionOrden}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <BotonAccion href="/panel/crm/segmentos" icono={<Users className="h-4 w-4" aria-hidden />}>
            Segmentos
          </BotonAccion>
          {puedeExportar ? (
            <>
              <BotonAccion href={hrefExport("csv")} icono={<FileText className="h-4 w-4" aria-hidden />} descarga>
                CSV
              </BotonAccion>
              <BotonAccion href={hrefExport("excel")} icono={<FileSpreadsheet className="h-4 w-4" aria-hidden />} descarga>
                EXCEL
              </BotonAccion>
              <BotonAccion href={hrefExport("pdf")} icono={<File className="h-4 w-4" aria-hidden />} descarga>
                PDF
              </BotonAccion>
            </>
          ) : null}
        </div>
      </div>

      {!enLinea ? (
        <p role="status" className="mb-4 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] font-semibold text-danger">
          Sin conexión — el directorio no se va a actualizar.
        </p>
      ) : null}

      <div className="flex items-start gap-3">
        <div className="@container min-w-0 flex-1">
          <div className="mb-5 rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-sm">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-text-muted" aria-hidden />
              <input
                type="search"
                aria-label="Buscar cliente por nombre, teléfono o correo"
                placeholder="Buscar por nombre, teléfono o correo…"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                maxLength={80}
                className="h-12 w-full rounded-xl border-2 border-border-subtle bg-bg pl-11 pr-11 text-[15px] text-text outline-none [appearance:none] placeholder:text-text-faint focus:border-accent [&::-webkit-search-cancel-button]:hidden"
              />
              {busqueda ? (
                <button
                  type="button"
                  aria-label="Borrar búsqueda"
                  onClick={() => setBusqueda("")}
                  className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-text-muted hover:bg-border-subtle"
                >
                  <X className="h-[18px] w-[18px]" aria-hidden />
                </button>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden />
                <select aria-label="Ordenar" value={orden} onChange={(e) => cambiar(setOrden)(e.target.value as OrdenDirectorio | "")} className={`${selectCls} pl-9`}>
                  <option value="">{q ? "Relevancia" : "Nombre A – Z"}</option>
                  <option value="nombre_asc">Nombre A – Z</option>
                  <option value="nombre_desc">Nombre Z – A</option>
                  <option value="recientes">Más recientes</option>
                  <option value="antiguos">Más antiguos</option>
                  <option value="ultima_visita">Última visita</option>
                  <option value="mas_visitas">Más visitas</option>
                </select>
              </div>
              <select aria-label="Estado" value={estado} onChange={(e) => cambiar(setEstado)(e.target.value as EstadoFiltro | "")} className={selectCls}>
                <option value="">Todos los estados</option>
                <option value="activo">Activos (últimos 90 días)</option>
                <option value="inactivo">Inactivos (más de 90 días)</option>
                <option value="sin_visitas">Sin visitas</option>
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
                role="switch"
                aria-checked={soloVip}
                aria-label="Solo VIP"
                onClick={() => cambiar(setSoloVip)(!soloVip)}
                className="flex h-11 items-center gap-2.5 rounded-xl border border-border-subtle bg-surface px-3.5 text-[13.5px] font-semibold text-text"
              >
                <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden />
                Solo VIP
                <span aria-hidden className={`relative h-5 w-9 rounded-full transition-colors ${soloVip ? "bg-accent" : "bg-border-subtle"}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${soloVip ? "left-[18px]" : "left-0.5"}`} />
                </span>
              </button>
              <button
                type="button"
                aria-expanded={masFiltros}
                onClick={() => setMasFiltros((v) => !v)}
                className="flex h-11 items-center gap-2 rounded-xl border border-border-subtle px-3.5 text-[13.5px] font-semibold text-text-muted hover:border-accent/40"
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden />
                Más filtros{filtrosExtra ? ` (${filtrosExtra})` : ""}
              </button>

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
              </div>
            </div>

            {masFiltros ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2.5 border-t border-border-subtle pt-3">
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
              </div>
            ) : null}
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
            <ul className="grid grid-cols-2 gap-4 @[60rem]:grid-cols-3 @[78rem]:grid-cols-4" aria-busy="true">
              {Array.from({ length: Math.min(limite, 8) }).map((_, i) => (
                <li key={i} className="h-[190px] animate-pulse rounded-2xl border border-border-subtle bg-surface" />
              ))}
            </ul>
          ) : !error && items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border px-4 py-14 text-center">
              <p className="text-[14px] font-bold text-text">{hayFiltros ? "Ningún cliente coincide con estos filtros." : "Todavía no tienes clientes."}</p>
              <p className="mt-1 text-[12.5px] text-text-muted">{hayFiltros ? "Prueba con otra búsqueda o quita algún filtro." : "Aparecerán aquí cuando reserven contigo."}</p>
              {hayFiltros ? (
                <Button size="sm" variant="secondary" className="mt-4" onClick={limpiar}>
                  Limpiar filtros
                </Button>
              ) : null}
            </div>
          ) : (
            <ul className={`grid grid-cols-2 gap-4 @[60rem]:grid-cols-3 @[78rem]:grid-cols-4 ${cargando ? "opacity-60 transition-opacity" : ""}`} aria-busy={cargando}>
              {items.map((c) => {
                const segmento = c.etiquetas.find((e) => e !== "VIP");
                return (
                  <li key={c.clienteId}>
                    <Link
                      href={`/panel/crm/${c.clienteId}`}
                      className="group relative flex h-full flex-col rounded-2xl border border-border-subtle bg-surface p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md focus-visible:border-accent"
                    >
                      <ArrowUpRight className="absolute right-3.5 top-3.5 h-4 w-4 text-text-muted transition-colors group-hover:text-accent" aria-hidden />
                      <div className="flex items-center gap-3.5 pr-5">
                        {c.fotoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.fotoUrl} alt="" className="h-16 w-16 shrink-0 rounded-full object-cover" loading="lazy" />
                        ) : (
                          <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[20px] font-bold text-accent">
                            {iniciales(c.nombre)}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-[17px] font-bold leading-tight text-text" title={c.nombre}>
                              {c.nombre}
                            </p>
                            {c.esVip ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11.5px] font-bold text-amber-700">
                                <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                                VIP
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 flex items-center gap-2 text-[13px] text-text-muted">
                            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span className="truncate">{c.telefono || "Sin teléfono"}</span>
                          </p>
                          <p className="mt-1 flex items-center gap-2 text-[13px] text-text-muted">
                            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span className="truncate" title={c.email ?? undefined}>
                              {c.email || "Sin correo"}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 flex items-end justify-between gap-2 border-t border-border-subtle pt-3">
                        <div>
                          <p className="whitespace-nowrap text-[11px] text-text-muted">Segmento</p>
                          <span className="mt-1.5 inline-block h-7 max-w-[84px] truncate rounded-full bg-border-subtle px-2.5 text-[12px] font-semibold leading-7 text-text">
                            {segmento ?? "—"}
                          </span>
                        </div>
                        <div className="shrink-0">
                          <p className="whitespace-nowrap text-[11px] text-text-muted">Última visita</p>
                          <p className="mt-1.5 flex h-7 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-text">
                            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
                            {fecha(c.ultimaVisita) ?? "Sin visitas"}
                          </p>
                        </div>
                        <div>
                          <p className="whitespace-nowrap text-[11px] text-text-muted">Valoración</p>
                          <div className="mt-1.5 flex h-7 items-center" role="img" aria-label={c.valoracion == null ? "Sin valoración" : `Valoración ${c.valoracion} de 5`}>
                            {c.valoracion == null ? (
                              <span className="text-[12px] text-text-faint">—</span>
                            ) : (
                              <Puntos valor={c.valoracion} />
                            )}
                          </div>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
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
          ) : null}
        </div>

        <nav aria-label="Índice alfabético" className="sticky top-4 flex shrink-0 flex-col items-center rounded-2xl border border-border-subtle bg-surface px-1 py-2 shadow-sm">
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
                className={`flex h-[22px] w-7 items-center justify-center rounded-md text-[12.5px] font-bold leading-none ${
                  activa ? "bg-accent text-ink" : n === 0 ? "text-text-faint/40" : "text-text-muted hover:bg-border-subtle hover:text-text"
                }`}
              >
                {l}
              </button>
            );
          })}
        </nav>
      </div>
    </section>
  );
}

function BotonAccion({ href, icono, children, descarga }: { href: string; icono: React.ReactNode; children: React.ReactNode; descarga?: boolean }) {
  const cls =
    "inline-flex h-11 items-center gap-2 rounded-xl border border-border-subtle bg-surface px-4 text-[13.5px] font-bold text-text shadow-sm transition-colors hover:border-accent/50";
  return descarga ? (
    <a href={href} className={cls}>
      {icono}
      {children}
    </a>
  ) : (
    <Link href={href} className={cls}>
      {icono}
      {children}
    </Link>
  );
}

/** Cinco puntos: llenos según el promedio redondeado; el color sube de naranja a verde con la nota. */
function Puntos({ valor }: { valor: number }) {
  const llenos = Math.max(0, Math.min(5, Math.round(valor)));
  const color = valor >= 4.5 ? "bg-green-500" : valor >= 3.5 ? "bg-lime-500" : valor >= 2.5 ? "bg-yellow-400" : "bg-orange-500";
  return (
    <span className="flex gap-[3px]" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={`h-2.5 w-2.5 rounded-full ${i < llenos ? color : "bg-border-subtle"}`} />
      ))}
    </span>
  );
}
