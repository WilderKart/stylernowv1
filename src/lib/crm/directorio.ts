import type { SupabaseClient } from "@supabase/supabase-js";

/** Umbral VIP (LTV) — mismo valor que `listarClientesCRM`; se calcula en cada lectura, nunca se guarda. */
export const UMBRAL_VIP_DIRECTORIO = 500000;

export const LIMITES_PAGINA = [8, 12, 16, 24] as const;

export type OrdenDirectorio = "nombre_asc" | "nombre_desc" | "recientes" | "antiguos" | "ultima_visita" | "mas_visitas";
export type UltimaVisitaRango = "7d" | "30d" | "90d" | "180d" | "mas180d";
export type VisitasRango = "0" | "1" | "2-5" | "6-10" | "11+";
export type ContactoFiltro = "telefono" | "email" | "sin";
export type EstadoFiltro = "activo" | "inactivo" | "sin_visitas";

export interface FiltrosDirectorio {
  q?: string;
  letra?: string;
  etiqueta?: string;
  soloVip?: boolean;
  ultimaVisita?: UltimaVisitaRango;
  visitas?: VisitasRango;
  contacto?: ContactoFiltro;
  estado?: EstadoFiltro;
  orden?: OrdenDirectorio;
  offset?: number;
  limite?: number;
}

export interface ClienteDirectorio {
  clienteId: string;
  nombre: string;
  fotoUrl: string | null;
  telefono: string | null;
  email: string | null;
  visitas: number;
  ultimaVisita: string | null;
  primeraVisita: string | null;
  ltv: number;
  /** Promedio de las reseñas visibles del cliente a este negocio (1–5); null si no ha dejado ninguna. */
  valoracion: number | null;
  etiquetas: string[];
  esVip: boolean;
}

const ORDENES: OrdenDirectorio[] = ["nombre_asc", "nombre_desc", "recientes", "antiguos", "ultima_visita", "mas_visitas"];
const DIA = 86_400_000;

/** Convierte los filtros de la interfaz en los parámetros de las funciones SQL (valida todo; nada llega crudo a la base). */
export function parametrosDirectorio(f: FiltrosDirectorio, negocioId: string, sedeId?: string | null, ahora = Date.now()) {
  const q = f.q?.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80) || null;
  let desde: string | null = null;
  let hasta: string | null = null;
  const dias = { "7d": 7, "30d": 30, "90d": 90, "180d": 180 } as const;
  if (f.ultimaVisita === "mas180d") hasta = new Date(ahora - 180 * DIA).toISOString();
  else if (f.ultimaVisita && f.ultimaVisita in dias) desde = new Date(ahora - dias[f.ultimaVisita] * DIA).toISOString();
  const v: Record<VisitasRango, [number | null, number | null]> = {
    "0": [0, 0],
    "1": [1, 1],
    "2-5": [2, 5],
    "6-10": [6, 10],
    "11+": [11, null],
  };
  const [vMin, vMax] = f.visitas && v[f.visitas] ? v[f.visitas] : [null, null];
  const letra = f.letra ? f.letra.trim().slice(0, 1) : null;
  return {
    p_negocio_id: negocioId,
    p_sede_id: sedeId ?? null,
    p_q: q,
    p_etiqueta: f.etiqueta?.trim() || null,
    p_solo_vip: !!f.soloVip,
    p_ultima_desde: desde,
    p_ultima_hasta: hasta,
    p_visitas_min: vMin,
    p_visitas_max: vMax,
    p_contacto: f.contacto === "telefono" || f.contacto === "email" || f.contacto === "sin" ? f.contacto : null,
    p_estado: f.estado === "activo" || f.estado === "inactivo" || f.estado === "sin_visitas" ? f.estado : null,
    p_umbral_vip: UMBRAL_VIP_DIRECTORIO,
    letra: letra && /\p{L}/u.test(letra) ? letra : null,
    orden: q && !f.orden ? "relevancia" : f.orden && ORDENES.includes(f.orden) ? f.orden : q ? "relevancia" : "nombre_asc",
  };
}

type Rpc = (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const rpcDe = (s: SupabaseClient) => (s.rpc as unknown as Rpc).bind(s);

type Fila = Record<string, unknown>;

export async function consultarDirectorio(
  supabase: SupabaseClient,
  f: FiltrosDirectorio,
  negocioId: string,
  sedeId?: string | null
): Promise<{ ok: true; items: ClienteDirectorio[]; total: number } | { ok: false; error: string }> {
  const p = parametrosDirectorio(f, negocioId, sedeId);
  const { letra, orden, ...base } = p;
  const limite = Math.min(Math.max(f.limite ?? 12, 1), 5000);
  const { data, error } = await rpcDe(supabase)("crm_directorio", {
    ...base,
    p_letra: letra,
    p_orden: orden,
    p_offset: Math.max(f.offset ?? 0, 0),
    p_limite: limite,
  });
  if (error) return { ok: false, error: error.message };
  const filas = (data ?? []) as { fila: Fila; total: number | string }[];
  return {
    ok: true,
    total: filas.length ? Number(filas[0].total) : 0,
    items: filas.map(({ fila: r }) => ({
      clienteId: String(r.cliente_id),
      nombre: String(r.nombre ?? ""),
      fotoUrl: (r.foto_url as string | null) ?? null,
      telefono: (r.telefono as string | null) ?? null,
      email: (r.email as string | null) ?? null,
      visitas: Number(r.visitas ?? 0),
      ultimaVisita: (r.ultima_visita as string | null) ?? null,
      primeraVisita: (r.primera_visita as string | null) ?? null,
      ltv: Number(r.ltv ?? 0),
      valoracion: r.valoracion == null ? null : Number(r.valoracion),
      etiquetas: (r.etiquetas as string[]) ?? [],
      esVip: !!r.es_vip,
    })),
  };
}

export async function consultarLetras(
  supabase: SupabaseClient,
  f: FiltrosDirectorio,
  negocioId: string,
  sedeId?: string | null
): Promise<{ ok: true; letras: Record<string, number> } | { ok: false; error: string }> {
  const { letra: _l, orden: _o, ...base } = parametrosDirectorio({ ...f, letra: undefined }, negocioId, sedeId);
  void _l;
  void _o;
  const { data, error } = await rpcDe(supabase)("crm_directorio_letras", base);
  if (error) return { ok: false, error: error.message };
  const letras: Record<string, number> = {};
  for (const r of (data ?? []) as { letra: string; total: number | string }[]) letras[r.letra.toUpperCase()] = Number(r.total);
  return { ok: true, letras };
}
