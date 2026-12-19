import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sincronizarPago } from "./sincronizar";
import { sincronizarWompi } from "./wompi/servicio";

/**
 * Confirmación de un cobro del cliente final a una barbería: Wompi es el único canal en línea (migración 249).
 * Un `pago` anterior de otra pasarela (Mercado Pago, previo a la 248) sigue pudiendo cerrarse por su camino antiguo
 * hasta que ese código se retire; ningún cobro nuevo se crea por ahí.
 */
export async function sincronizarCobroCliente(pagoId: string) {
  const { data } = await createAdminClient().from("pago").select("pasarela").eq("id", pagoId).maybeSingle();
  if (data?.pasarela === "WOMPI") return sincronizarWompi(pagoId);
  return sincronizarPago(pagoId);
}
