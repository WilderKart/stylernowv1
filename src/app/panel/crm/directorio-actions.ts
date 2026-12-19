"use server";

import { resolverContexto } from "@/lib/auth/resolver-contexto";
import { consultarDirectorio, consultarLetras, type ClienteDirectorio, type FiltrosDirectorio } from "@/lib/crm/directorio";
import { createClient } from "@/lib/supabase/server";

type Res<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * El negocio y la sede salen SIEMPRE del contexto resuelto en el servidor (nunca del cliente): un GUARDIAN queda
 * fijado a su sede y nadie puede consultar otro negocio cambiando parámetros. RLS sigue aplicando sobre la vista.
 */
async function alcance() {
  const ctx = await resolverContexto();
  if (!ctx.userId || !ctx.negocioId || (ctx.rol !== "BARBERIA" && ctx.rol !== "GUARDIAN")) return null;
  return { negocioId: ctx.negocioId, sedeId: ctx.rol === "GUARDIAN" ? ctx.sedeId : null };
}

export async function directorioClientes(
  filtros: FiltrosDirectorio
): Promise<Res<{ items: ClienteDirectorio[]; total: number; letras: Record<string, number> }>> {
  const a = await alcance();
  if (!a) return { ok: false, error: "No tienes acceso a los clientes." };
  const supabase = await createClient();
  const [lista, letras] = await Promise.all([
    consultarDirectorio(supabase, filtros, a.negocioId, a.sedeId),
    consultarLetras(supabase, filtros, a.negocioId, a.sedeId),
  ]);
  if (!lista.ok) return { ok: false, error: "No se pudo cargar el directorio. Intenta de nuevo." };
  return { ok: true, data: { items: lista.items, total: lista.total, letras: letras.ok ? letras.letras : {} } };
}

export async function etiquetasDirectorio(): Promise<Res<{ etiqueta: string; total: number }[]>> {
  const a = await alcance();
  if (!a) return { ok: false, error: "No tienes acceso a los clientes." };
  const supabase = await createClient();
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: object) => Promise<{ data: { etiqueta: string; total: number | string }[] | null; error: unknown }>)
    .call(supabase, "crm_directorio_etiquetas", { p_negocio_id: a.negocioId });
  if (error) return { ok: false, error: "No se pudieron cargar los segmentos." };
  return { ok: true, data: (data ?? []).map((r) => ({ etiqueta: r.etiqueta, total: Number(r.total) })) };
}
