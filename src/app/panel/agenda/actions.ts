"use server";
import { avisoPorFallosDePipeline } from "@/lib/pipeline/fallos";
import { patronSinTildes } from "@/lib/busqueda/sin-tildes";
import { estadoVisualPago, type EstadoVisualPago } from "@/lib/pagos-directos/estado-visual";

import { MENSAJE_RESTRINGIDA } from "@/lib/suscripcion/estado-operativo";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { enviarMensaje, listarMensajes, marcarChatLeido, type MensajeChat } from "@/lib/cliente/chat";

type Resultado<T = undefined> =
  | ({ ok: true; aviso?: string } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string };

async function usuarioActual() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("NO_AUTENTICADO");
  return { supabase, userId: user.id };
}

const MENSAJES_ERROR: Record<string, string> = {
  SUSCRIPCION_RESTRINGIDA: MENSAJE_RESTRINGIDA,
  NO_AUTORIZADO: "No tienes permiso sobre esa reserva.",
  NEGOCIO_NO_DISPONIBLE: "Este negocio no está activo en este momento.",
  CLIENTE_NO_ENCONTRADO: "No encontramos ningún cliente con ese dato.",
  SLOT_NO_DISPONIBLE: "Ese horario ya no está disponible — elige otro.",
  STAFF_NO_DISPONIBLE: "Ese Staff no está disponible en ese horario.",
  RESERVA_NO_ENCONTRADA: "No encontramos esa reserva.",
  RESERVA_NO_REPROGRAMABLE: "Solo se pueden reprogramar reservas confirmadas.",
  RESERVA_NO_REASIGNABLE: "Esa reserva ya no se puede reasignar.",
  RESERVA_NO_CANCELABLE: "Esa reserva ya no se puede cancelar.",
  CANCELACION_NEGOCIO_MUY_TARDE: "Con menos de 2 horas de anticipación el negocio ya no puede cancelar. Si el cliente no llega, márcalo como «No se presentó».",
  FUERA_DE_VENTANA_REPROGRAMACION: "Ya pasó la ventana para reprogramar esta reserva tú mismo — contacta al negocio.",
};

function traducirError(mensaje: string) {
  const clave = Object.keys(MENSAJES_ERROR).find((k) => mensaje.includes(k));
  return clave ? MENSAJES_ERROR[clave] : mensaje;
}

// ── Lectura: citas de un rango + bloqueos ──────────────────────────────────

export interface CitaAgenda {
  id: string;
  horaInicio: string;
  horaFin: string;
  estado: string;
  clienteId: string;
  clienteNombre: string;
  clienteTelefono: string | null;
  staffId: string | null;
  montoTotal: number;
  servicios: string;
  servicioIds: string[];
  /** Estado visual unificado. Solo si quien consulta puede ver pagos (propietario o verificador autorizado); si no, null. */
  estadoVisual: EstadoVisualPago | null;
  /** Comprobante recibido y pendiente de verificar: cuenta regresiva desde el servidor. Solo para quien puede verificar. */
  pagoPorVerificar: { pagoId: string; tipoPago: string | null; montoReportado: number; requiereRevisionMonto: boolean; venceMs: number; ahoraServidorMs: number; sedeNombre: string | null } | null;
}

export async function listarCitas(
  sedeId: string,
  desdeISO: string,
  hastaISO: string
): Promise<Resultado<CitaAgenda[]>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase
      .from("reserva")
      .select(
        `id, estado, hora_inicio, hora_fin, staff_id, monto_total, negocio_id, expira_at, cancelado_motivo,
         sede:sede_id (nombre),
         pago_reserva (id, estado, tipo_pago, monto_reportado, requiere_revision_monto, metodo, created_at),
         cliente:cliente_id (id, nombre, telefono),
         reserva_servicio (servicio_id, servicio:servicio_id (nombre))`
      )
      .eq("sede_id", sedeId)
      .neq("estado", "CANCELADA")
      .gte("hora_inicio", desdeISO)
      .lt("hora_inicio", hastaISO)
      .order("hora_inicio", { ascending: true });
    if (error) return { ok: false, error: error.message };

    // Quién ve pagos lo decide la base (propietario, o administrador/guardian con permiso en esta sede); RLS ya filtra pago_reserva.
    const negocioId = data?.[0]?.negocio_id;
    const puedeVerPagos = negocioId ? (await supabase.rpc("puede_verificar_pago_directo", { p_negocio_id: negocioId, p_sede_id: sedeId })).data === true : false;
    const ahoraServidorMs = Date.now();
    const citas: CitaAgenda[] = (data ?? []).map((r) => {
      const pagos = ((r as unknown as { pago_reserva?: { id: string; estado: string; tipo_pago: string | null; monto_reportado: number; requiere_revision_monto: boolean; metodo: string; created_at: string }[] }).pago_reserva ?? [])
        .filter((p) => p.metodo === "TRANSFERENCIA_DIRECTA")
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const pago = puedeVerPagos ? pagos[0] ?? null : null;
      const porVerificar = pago && pago.estado === "REPORTADO" && r.estado === "PENDIENTE_PAGO" && r.expira_at;
      const cliente = r.cliente as unknown as { id: string; nombre: string; telefono: string | null } | null;
      return {
        id: r.id,
        horaInicio: r.hora_inicio,
        horaFin: r.hora_fin,
        estado: r.estado,
        clienteId: cliente?.id ?? "",
        clienteNombre: cliente?.nombre ?? "Cliente",
        clienteTelefono: cliente?.telefono ?? null,
        staffId: r.staff_id,
        montoTotal: r.monto_total,
        estadoVisual: puedeVerPagos ? estadoVisualPago({ reservaEstado: r.estado, canceladoMotivo: r.cancelado_motivo, pagoEstado: pago?.estado ?? null, requiereRevisionMonto: pago?.requiere_revision_monto }) : null,
        pagoPorVerificar: porVerificar && pago
          ? { pagoId: pago.id, tipoPago: pago.tipo_pago, montoReportado: Number(pago.monto_reportado), requiereRevisionMonto: pago.requiere_revision_monto, venceMs: new Date(r.expira_at as string).getTime(), ahoraServidorMs, sedeNombre: (r.sede as unknown as { nombre: string } | null)?.nombre ?? null }
          : null,
        servicioIds: (r.reserva_servicio ?? []).map((rs) => rs.servicio_id),
        servicios: (r.reserva_servicio ?? [])
          .map((rs) => (rs.servicio as unknown as { nombre: string } | null)?.nombre)
          .filter(Boolean)
          .join(" + "),
      };
    });
    return { ok: true, data: citas };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export interface BloqueoAgenda {
  id: string;
  vinculoId: string;
  fechaInicio: string;
  fechaFin: string;
  motivo: string | null;
}

export async function listarBloqueos(
  vinculoIds: string[],
  desdeISO: string,
  hastaISO: string
): Promise<Resultado<BloqueoAgenda[]>> {
  try {
    if (vinculoIds.length === 0) return { ok: true, data: [] };
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase
      .from("bloqueo_ausencia")
      .select("id, vinculo_id, fecha_inicio, fecha_fin, motivo")
      .in("vinculo_id", vinculoIds)
      .lt("fecha_inicio", hastaISO)
      .gt("fecha_fin", desdeISO);
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      data: (data ?? []).map((b) => ({
        id: b.id,
        vinculoId: b.vinculo_id,
        fechaInicio: b.fecha_inicio,
        fechaFin: b.fecha_fin,
        motivo: b.motivo,
      })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function crearBloqueo(datos: {
  vinculoId: string;
  fechaInicio: string;
  fechaFin: string;
  motivo?: string;
}): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.from("bloqueo_ausencia").insert({
      vinculo_id: datos.vinculoId,
      fecha_inicio: datos.fechaInicio,
      fecha_fin: datos.fechaFin,
      motivo: datos.motivo || null,
    });
    if (error) {
      return {
        ok: false,
        error: error.code === "23514" ? "La fecha de fin debe ser posterior a la de inicio." : error.message,
      };
    }
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function eliminarBloqueo(id: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.from("bloqueo_ausencia").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Buscar cliente existente (para reserva manual) ─────────────────────────
// RLS (perfil_select_crm_negocio): solo clientes que ya tuvieron al menos
// una Reserva con este negocio son visibles aquí — un cliente genuinamente
// nuevo todavía no puede buscarse por este camino (docs/PENDING_DECISIONS.md).

export interface ClienteEncontrado {
  id: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
}

export async function buscarClienteExistente(negocioId: string, busqueda: string): Promise<Resultado<ClienteEncontrado[]>> {
  try {
    const { supabase } = await usuarioActual();
    const b = busqueda.trim().replace(/[%_,()]/g, " ").trim();
    if (!b) return { ok: true, data: [] };

    const { data: reservas } = await supabase
      .from("reserva")
      .select("cliente_id")
      .eq("negocio_id", negocioId)
      .order("hora_inicio", { ascending: false })
      .limit(500);
    const clienteIds = [...new Set((reservas ?? []).map((r) => r.cliente_id))];
    if (clienteIds.length === 0) return { ok: true, data: [] };

    const { data, error } = await supabase
      .from("perfil")
      .select("id, nombre, telefono, email")
      .in("id", clienteIds)
      .or(`nombre.ilike.%${patronSinTildes(b)}%,telefono.ilike.%${b}%,email.ilike.%${b}%`)
      .limit(10);
    if (error) return { ok: false, error: error.message };
    return { ok: true, data: data ?? [] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Servicios activos (para el formulario de cita manual) ─────────────────

export async function listarServiciosActivos(
  negocioId: string
): Promise<Resultado<{ id: string; nombre: string; duracionMinutos: number; precioBase: number }[]>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase
      .from("servicio")
      .select("id, nombre, duracion_minutos, precio_base")
      .eq("negocio_id", negocioId)
      .eq("estado", "ACTIVO")
      .order("nombre");
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      data: (data ?? []).map((s) => ({ id: s.id, nombre: s.nombre, duracionMinutos: s.duracion_minutos, precioBase: s.precio_base })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Slots disponibles (reutiliza el motor ya verificado) ───────────────────

export interface SlotAgenda {
  horaInicio: string;
  horaFin: string;
  staffId: string | null;
  disponible: boolean;
}

export async function obtenerSlotsAgenda(datos: {
  sedeId: string;
  servicioIds: string[];
  fechaISO: string;
  staffId?: string | null;
}): Promise<Resultado<SlotAgenda[]>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("slots_disponibles", {
      p_sede_id: datos.sedeId,
      p_servicio_ids: datos.servicioIds,
      p_fecha: datos.fechaISO,
      p_staff_id: datos.staffId ?? undefined,
    });
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      data: (data ?? [])
        .filter((s) => s.disponible)
        .map((s) => ({ horaInicio: s.hora_inicio, horaFin: s.hora_fin, staffId: s.staff_id, disponible: s.disponible })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Crear cita manual, reprogramar, reasignar, cancelar ───────────────────

export async function crearCitaManual(datos: {
  sedeId: string;
  servicioIds: string[];
  horaInicio: string;
  clienteId: string;
  staffId?: string | null;
}): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("crear_reserva_manual", {
      p_sede_id: datos.sedeId,
      p_servicio_ids: datos.servicioIds,
      p_hora_inicio: datos.horaInicio,
      p_cliente_id: datos.clienteId,
      p_staff_id: datos.staffId ?? undefined,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function reprogramarCita(reservaId: string, nuevaHoraInicio: string, motivo?: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("reprogramar_reserva", {
      p_reserva_id: reservaId,
      p_nueva_hora_inicio: nuevaHoraInicio,
      p_motivo: motivo || undefined,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function reasignarStaff(reservaId: string, nuevoStaffId: string, motivo?: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("reasignar_staff_reserva", {
      p_reserva_id: reservaId,
      p_nuevo_staff_id: nuevoStaffId,
      p_motivo: motivo || undefined,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function cancelarCita(reservaId: string, motivo?: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("cancelar_reserva", {
      p_reserva_id: reservaId,
      p_motivo: motivo || undefined,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    // Cancela el negocio: la RPC encoló el reembolso del 100 %; se ejecuta ya.
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

/** No presentación: solo después de la hora de inicio; el anticipo no se devuelve (0 %); si el cliente pagó el servicio completo, el resto se le devuelve (migración 207). */
export async function marcarNoShow(reservaId: string, motivo?: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("marcar_no_show", {
      p_reserva_id: reservaId,
      p_motivo: motivo || undefined,
    });
    if (error) {
      if (error.message.includes("NO_SHOW_ANTES_DE_LA_HORA")) {
        return { ok: false, error: "Solo puedes marcar no presentación después de la hora de la cita." };
      }
      if (error.message.includes("TRANSICION_RESERVA_INVALIDA")) {
        return { ok: false, error: "Solo una cita confirmada puede marcarse como no presentada." };
      }
      return { ok: false, error: traducirError(error.message) };
    }
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

/** Completa una cita fuera de POS: dispara fidelidad idempotente sin cobrar productos. */
export async function completarCitaSinPos(reservaId: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("completar_reserva_sin_pos", { p_reserva_id: reservaId });
    if (error) return { ok: false, error: traducirError(error.message) };
    revalidatePath("/panel/agenda");
    revalidatePath("/panel/lealtad");
    revalidatePath("/panel/pos");
    return { ok: true, aviso: avisoPorFallosDePipeline(data, "completar_reserva_sin_pos") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Chat de la reserva (el negocio habla con el cliente de la cita) ─────────────────────────────────
// Reutiliza las funciones de la base (chat_listar / chat_enviar / chat_marcar_leido): ellas deciden por auth.uid() si el
// usuario es dueño, guardián o el staff asignado a la cita. Nada de esto lo decide el navegador.

export async function listarChatCita(reservaId: string): Promise<Resultado<MensajeChat[]>> {
  const r = await listarMensajes(reservaId, { limite: 50 });
  return r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error };
}

export async function enviarChatCita(reservaId: string, cuerpo: string): Promise<Resultado<MensajeChat>> {
  const r = await enviarMensaje(reservaId, cuerpo);
  return r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error };
}

export async function marcarChatCitaLeido(reservaId: string): Promise<Resultado<boolean>> {
  const r = await marcarChatLeido(reservaId);
  return r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error };
}
