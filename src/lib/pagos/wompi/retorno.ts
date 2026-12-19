import "server-only";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { leerPagoPropio } from "@/lib/pagos/leer-pago-propio";
import { sincronizarWompi, type ResultadoWompi } from "./servicio";

export type VerificacionRetorno = { ok: true; resultado: ResultadoWompi } | { ok: false; codigo: "NO_AUTENTICADO" | "RESERVA_NO_ENCONTRADA" | "SIN_PAGO_WOMPI" };

/**
 * Respaldo por retorno del checkout (por si el webhook no llegó o la barbería no lo configuró). El `transaction_id` viene del navegador y NO es
 * de fiar: solo se usa para preguntarle a Wompi con la llave de la barbería, y `sincronizarWompi` exige que su referencia sea un intento de este pago.
 */
export async function verificarRetornoWompi(reservaId: string, transaccionId: string | null): Promise<VerificacionRetorno> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, codigo: "NO_AUTENTICADO" };
  // Con la sesión del usuario: la RLS de `reserva` garantiza que es SU reserva.
  const { data: reserva } = await supabase.from("reserva").select("id").eq("id", reservaId).maybeSingle();
  if (!reserva) return { ok: false, codigo: "RESERVA_NO_ENCONTRADA" };
  const { data } = await (createAdminClient() as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { eq: (c: string, v: string) => { order: (c: string, o: object) => { limit: (n: number) => Promise<{ data: Array<{ id: string }> | null }> } } } } } })
    .from("pago").select("id").eq("reserva_id", reservaId).eq("pasarela", "WOMPI").order("created_at", { ascending: false }).limit(1);
  const pagoId = data?.[0]?.id;
  if (!pagoId) return { ok: false, codigo: "SIN_PAGO_WOMPI" };
  return { ok: true, resultado: await sincronizarWompi(pagoId, transaccionId) };
}

/** Destino al que vuelve el comprador tras pagar una gift card o una membresía; null si el pago no es suyo o no es de una compra. */
export async function verificarRetornoCompraWompi(pagoId: string, transaccionId: string | null): Promise<{ destino: string } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await createAdminClient().from("pago").select("tipo, pasarela, metadata").eq("id", pagoId).maybeSingle();
  if (!data || data.pasarela !== "WOMPI" || (data.tipo !== "GIFT_CARD" && data.tipo !== "MEMBRESIA")) return null;
  // Misma comprobación de propiedad que el polling de la pantalla: si no es suyo, se responde como si no existiera.
  if (!(await leerPagoPropio(pagoId, user.id, data.tipo))) return null;
  await sincronizarWompi(pagoId, transaccionId).catch(() => null);
  if (data.tipo === "GIFT_CARD") return { destino: `/gift-cards/comprar?desde=pago&pagoId=${pagoId}` };
  const planId = (data.metadata as { plan_id?: string } | null)?.plan_id;
  if (!planId || !/^[0-9a-f-]{36}$/i.test(planId)) return null;
  return { destino: `/checkout/membresia/${planId}?desde=pago&pagoId=${pagoId}` };
}
