import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Worker de reembolsos (migración 116).
 *
 * La base decide QUÉ se devuelve y CUÁNTO (`cancelar_reserva` crea la fila en `reembolso`). Wompi no ofrece una API de reembolso
 * para todos los medios (solo anula tarjetas), y además el dinero está en la cuenta de la BARBERÍA, no en la de StylerNow: por eso la devolución
 * de un cobro de Wompi la hace la barbería desde su panel de Wompi. Este worker no mueve dinero: deja cada solicitud en
 * REQUIERE_REVISION con el motivo `DEVOLUCION_MANUAL`, que es la cola que ya ve el Super Admin (admin_reintentar_reembolso) y
 * queda auditada. Un reembolso solo pasa a REEMBOLSADO cuando alguien lo confirma (nunca por enviar la solicitud).
 */

export interface ResumenReembolsos {
  procesados: number;
  confirmados: number;
  enCurso: number;
  fallidos: number;
  manuales: number;
}

interface FilaReembolso {
  id: string;
}

export async function procesarReembolsosPendientes(limite = 20): Promise<ResumenReembolsos> {
  const resumen: ResumenReembolsos = { procesados: 0, confirmados: 0, enCurso: 0, fallidos: 0, manuales: 0 };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("reembolso_tomar_pendientes", { p_limite: limite });
  if (error) throw new Error(`reembolso_tomar_pendientes: ${error.message}`);
  for (const fila of (data ?? []) as FilaReembolso[]) {
    resumen.procesados += 1;
    const { error: e } = await (admin as unknown as { rpc: (n: string, a: object) => Promise<{ error: { message: string } | null }> }).rpc("reembolso_marcar_manual", {
      p_reembolso_id: fila.id,
      p_motivo: "DEVOLUCION_MANUAL",
    });
    if (e) {
      resumen.fallidos += 1;
      console.error("[reembolsos] no se pudo dejar la devolución como manual", fila.id, e.message);
    } else {
      resumen.manuales += 1;
    }
  }
  return resumen;
}

/** Variante que nunca lanza, para llamarla tras una cancelación sin romper la respuesta. */
export async function procesarReembolsosSinFallar(limite = 5) {
  try {
    return await procesarReembolsosPendientes(limite);
  } catch (e) {
    console.error("[reembolsos] el worker falló; el cron diario reintenta", e);
    return null;
  }
}
