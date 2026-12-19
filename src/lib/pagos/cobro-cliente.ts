import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { confirmarCobroBold } from "./bold/servicio";
import { sincronizarWompi } from "./wompi/servicio";

/**
 * Confirma un cobro contra la pasarela que lo originó. Hay solo dos:
 *  - WOMPI: el cliente final le paga a la barbería con las llaves de la propia barbería.
 *  - BOLD: la barbería le paga a TAWILSTACK (planes, adicionales, facturación).
 * Mercado Pago ya no existe en StylerNow (migración 250): un pago con otra pasarela no se toca.
 */
export async function sincronizarCobroCliente(pagoId: string) {
  const { data } = await createAdminClient().from("pago").select("pasarela").eq("id", pagoId).maybeSingle();
  if (data?.pasarela === "WOMPI") return sincronizarWompi(pagoId);
  if (data?.pasarela === "BOLD") return (await confirmarCobroBold(pagoId)).resultado;
  return { estado: "SIN_CAMBIOS" as const, motivo: "PASARELA_NO_SOPORTADA" };
}
