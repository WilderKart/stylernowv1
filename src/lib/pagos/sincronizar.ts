import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Reconciliación de un cobro de StylerNow contra la pasarela.
 *
 * Mercado Pago está RETIRADO (migración 229): ya no existe consulta, webhook ni reembolso contra su API. El único proveedor de
 * cobros de TAWILSTACK es Bold (API Link); su estado se confirma contra Bold en `bold/servicio.ts`. Los pagos directos de los clientes
 * a las barberías NO pasan por aquí: no son ingresos de TAWILSTACK y los verifica cada barbería (`verificar_pago_reserva`).
 * Un `pago` histórico de otro proveedor queda como registro y no se vuelve a consultar.
 */

export type ResultadoSincronizacion =
  | { estado: "APROBADO"; reservaId: string | null }
  | { estado: "RECHAZADO"; reservaId: string | null }
  | { estado: "PENDIENTE" }
  | { estado: "SIN_CAMBIOS"; motivo: string }
  | { estado: "REEMBOLSADO"; motivo: string }
  | { estado: "EN_DISPUTA"; reservaId: string | null }
  | { estado: "REQUIERE_REVISION"; motivo: string };

/** Confirma contra Bold el cobro indicado. Para cualquier otro proveedor no hace nada (queda como está). */
export async function sincronizarPago(pagoId: string): Promise<ResultadoSincronizacion> {
  const { data } = await createAdminClient().from("pago").select("pasarela").eq("id", pagoId).maybeSingle();
  if (data?.pasarela === "BOLD") {
    const { confirmarCobroBold } = await import("./bold/servicio");
    return (await confirmarCobroBold(pagoId)).resultado;
  }
  return { estado: "SIN_CAMBIOS", motivo: "PROVEEDOR_NO_SOPORTADO" };
}
