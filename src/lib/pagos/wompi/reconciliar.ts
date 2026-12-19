import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sincronizarWompi } from "./servicio";

/**
 * Red de seguridad del cron diario: si el webhook no llegó y el cliente no volvió a StylerNow, un cobro de Wompi quedaría PENDIENTE para siempre.
 * Reconsulta a Wompi (con la llave de la barbería dueña) los cobros pendientes de más de 15 minutos y menos de 7 días. Nunca cobra ni devuelve nada.
 */
export async function reconciliarCobrosWompi(limite = 30, presupuestoMs = 20_000): Promise<{ revisados: number; cambiados: number; fallidos: number }> {
  const resumen = { revisados: 0, cambiados: 0, fallidos: 0 };
  const ahora = Date.now();
  const { data, error } = await createAdminClient()
    .from("pago")
    .select("id")
    .eq("pasarela", "WOMPI")
    .eq("estado", "PENDIENTE")
    .not("id_preferencia_pasarela", "is", null)
    .lt("created_at", new Date(ahora - 15 * 60_000).toISOString())
    .gt("created_at", new Date(ahora - 7 * 24 * 3_600_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(limite);
  if (error) throw new Error(`reconciliarCobrosWompi: ${error.message}`);
  const fin = ahora + presupuestoMs;
  for (const { id } of data ?? []) {
    if (Date.now() >= fin) break;
    resumen.revisados += 1;
    try {
      const r = await sincronizarWompi(id);
      if (r.estado === "APROBADO" || r.estado === "RECHAZADO") resumen.cambiados += 1;
    } catch (e) {
      resumen.fallidos += 1;
      console.error("[conciliacion wompi] no se pudo reconsultar el pago", id, e instanceof Error ? e.message : e);
    }
  }
  return resumen;
}
