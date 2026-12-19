"use server";

import { resolverContexto } from "@/lib/auth/resolver-contexto";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export interface Devolucion {
  id: string;
  reservaId: string;
  monto: number;
  pct: number;
  motivo: string;
  estado: string;
  creadaAt: string;
  confirmadaAt: string | null;
  clienteNombre: string | null;
  clienteTelefono: string | null;
  horaCita: string | null;
  pagoMonto: number | null;
  pasarela: string | null;
  idTransaccion: string | null;
  referencia: string | null;
}

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Rpc = { rpc: (n: string, a?: object) => Promise<{ data: unknown; error: { message: string } | null }> };

/** Solo el propietario: la devolución sale de SU cuenta. La base vuelve a exigirlo (`is_barberia_de`). */
async function sesionDueno() {
  const c = await resolverContexto();
  if (!c.userId || c.rol !== "BARBERIA" || !c.negocioId) throw new Error("NO_AUTORIZADO");
  return (await createClient()) as unknown as Rpc;
}

interface Fila {
  id: string; reserva_id: string; monto: number; pct: number; motivo: string; estado: string; created_at: string; confirmado_at: string | null;
  cliente_nombre: string | null; cliente_telefono: string | null; hora_inicio: string | null; pago_monto: number | null; pago_pasarela: string | null;
  id_transaccion: string | null; referencia: string | null;
}

export async function listarDevoluciones(estado: "PENDIENTES" | "HECHAS"): Promise<Resultado<{ data: Devolucion[] }>> {
  try {
    const db = await sesionDueno();
    const { data, error } = await db.rpc("reembolsos_negocio", { p_estado: estado });
    if (error) return { ok: false, error: "No pudimos cargar las devoluciones." };
    return {
      ok: true,
      data: ((data ?? []) as Fila[]).map((f) => ({
        id: f.id, reservaId: f.reserva_id, monto: Number(f.monto), pct: Number(f.pct), motivo: f.motivo, estado: f.estado, creadaAt: f.created_at,
        confirmadaAt: f.confirmado_at, clienteNombre: f.cliente_nombre, clienteTelefono: f.cliente_telefono, horaCita: f.hora_inicio,
        pagoMonto: f.pago_monto == null ? null : Number(f.pago_monto), pasarela: f.pago_pasarela, idTransaccion: f.id_transaccion, referencia: f.referencia,
      })),
    };
  } catch {
    return { ok: false, error: "No tienes permiso para ver las devoluciones." };
  }
}

export async function confirmarDevolucion(id: string, referencia: string): Promise<Resultado> {
  try {
    const db = await sesionDueno();
    const { error } = await db.rpc("reembolso_confirmar_negocio", { p_reembolso_id: id, p_referencia: referencia.trim() || null });
    if (error) return { ok: false, error: "No pudimos registrar la devolución. Intenta de nuevo." };
    revalidatePath("/panel/devoluciones");
    return { ok: true };
  } catch {
    return { ok: false, error: "No tienes permiso para confirmar devoluciones." };
  }
}
