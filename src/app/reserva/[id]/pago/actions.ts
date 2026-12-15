"use server";

import { MENSAJES_COMPROBANTE, marcarComprobanteVerificado, verificarComprobanteEnServidor } from "@/lib/pagos-directos/comprobante";
import { traducirErrorPagos } from "@/lib/pagos-directos/errores";
import { createClient } from "@/lib/supabase/server";

/**
 * Anticipo OPCIONAL (migración 129): el cliente confirma sin pagar. La base verifica que sea su reserva,
 * que siga pendiente y que el negocio permita el anticipo opcional; el navegador no decide nada.
 */
export async function confirmarSinAnticipo(reservaId: string): Promise<{ ok: true } | { ok: false; mensaje: string; expirada?: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, mensaje: "Inicia sesión para continuar." };
  const { error } = await (supabase as unknown as {
    rpc: (n: string, a: object) => Promise<{ error: { message: string } | null }>;
  }).rpc("confirmar_reserva_sin_anticipo", { p_reserva_id: reservaId });
  if (error) {
    if (error.message.includes("ANTICIPO_OBLIGATORIO")) return { ok: false, mensaje: "Este negocio exige el anticipo para confirmar." };
    if (error.message.includes("RESERVA_NO_PAGABLE")) return { ok: false, mensaje: "El bloqueo temporal de tu turno terminó. Vamos a revisar si el horario sigue disponible.", expirada: true };
    if (error.message.includes("PAGO_YA_PROCESADO")) return { ok: false, mensaje: "Esta reserva ya está pagada." };
    return { ok: false, mensaje: "No pudimos confirmar la reserva. Intenta de nuevo." };
  }
  return { ok: true };
}

/**
 * Pago DIRECTO al negocio (migración 194). El comprobante ya se subió desde el navegador a Storage (bucket privado,
 * ruta <negocio>/<reserva>/…). Aquí solo se registra: la base valida dueño de la reserva, monto, ruta y hash único, y
 * deja la cita pendiente de verificación del negocio (migración 223). Nada de esto pasa por Wompi/Mercado Pago.
 */
export async function registrarPagoDirecto(datos: {
  reservaId: string;
  /** Solo anticipo o pago total. El importe ESPERADO lo calcula el servidor; el cliente solo declara lo que transfirió. */
  tipoPago: "ANTICIPO" | "TOTAL";
  monto: number;
  rutaComprobante: string;
  hashComprobante: string;
  aceptaPolitica: boolean;
  /** Chulo independiente de la «Información importante» (el dinero va directo al negocio). */
  aceptaInfoPagoDirecto: boolean;
  /** Medio con el que pagó el cliente (obligatorio cuando el negocio tiene medios nuevos) y referencia opcional de la transacción. */
  medioId?: string;
  referenciaTransaccion?: string;
}): Promise<{ ok: true } | { ok: false; mensaje: string; expirada?: boolean }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, mensaje: "Inicia sesión para continuar." };
  if (datos.aceptaPolitica !== true) return { ok: false, mensaje: "Debes aceptar la política de cancelación para continuar." };
  if (datos.aceptaInfoPagoDirecto !== true) return { ok: false, mensaje: "Debes aceptar la información importante del pago directo para continuar." };
  if (datos.tipoPago !== "ANTICIPO" && datos.tipoPago !== "TOTAL") return { ok: false, mensaje: traducirErrorPagos("TIPO_PAGO_INVALIDO") };
  if (!Number.isFinite(datos.monto) || datos.monto <= 0) return { ok: false, mensaje: "Escribe el monto que transferiste." };
  // Punto 7: el servidor descarga el archivo y comprueba que exista, su tipo real, su tamaño y que el hash sea el suyo.
  const comprobante = await verificarComprobanteEnServidor(datos.rutaComprobante, datos.reservaId, datos.hashComprobante);
  if (!comprobante.ok) return { ok: false, mensaje: MENSAJES_COMPROBANTE[comprobante.motivo] };

  const { error: eAcepta } = await supabase.rpc("aceptar_politica_reserva", { p_reserva_id: datos.reservaId });
  if (eAcepta) {
    if (eAcepta.message.includes("RESERVA_NO_PAGABLE")) return { ok: false, mensaje: "El bloqueo temporal de tu turno terminó. Vamos a revisar si el horario sigue disponible.", expirada: true };
    return { ok: false, mensaje: "No pudimos registrar tu aceptación. Intenta de nuevo." };
  }
  // Evidencia independiente de la «Información importante» (texto exacto, cuenta de destino y montos).
  const { error: eInfo } = await supabase.rpc("aceptar_informacion_pago_directo", { p_reserva_id: datos.reservaId });
  if (eInfo) {
    if (eInfo.message.includes("RESERVA_NO_PAGABLE")) return { ok: false, mensaje: "El bloqueo temporal de tu turno terminó. Vamos a revisar si el horario sigue disponible.", expirada: true };
    return { ok: false, mensaje: traducirErrorPagos(eInfo.message) };
  }
  const { data: pagoId, error } = await supabase.rpc("registrar_pago_directo_reserva", {
    p_reserva_id: datos.reservaId,
    p_tipo_pago: datos.tipoPago,
    p_monto_reportado: Math.round(datos.monto),
    p_comprobante_url: datos.rutaComprobante,
    p_comprobante_hash: datos.hashComprobante,
    p_medio_id: datos.medioId || undefined,
    p_referencia_transaccion: datos.referenciaTransaccion?.trim() || undefined,
  });
  if (error) return { ok: false, mensaje: traducirErrorPagos(error.message) };
  if (pagoId) await marcarComprobanteVerificado(pagoId as string, datos.hashComprobante);
  return { ok: true };
}

/** Fases que devuelve la base (migración 230). La pantalla nunca decide por su cuenta si el tiempo venció. */
export type FasePagoDirecto =
  | "PAGO" | "VERIFICACION" | "CONFIRMADA" | "RECHAZADO" | "TIEMPO_AGOTADO" | "VENCIDA" | "VERIFICACION_VENCIDA" | "CANCELADA" | "OTRO";

export interface EstadoPagoDirectoCliente {
  fase: FasePagoDirecto;
  /** Hora del servidor (ms desde epoch) en el instante de la consulta: el navegador corrige su desfase con ella. */
  ahoraMs: number;
  /** PAGO: vence el pago · VERIFICACION: vence la verificación del negocio. */
  expiraMs: number | null;
  comprobanteMs: number | null;
  horarioLiberado: boolean;
  negocioSlug: string | null;
  negocioNombre: string | null;
}

/** Estado autoritativo del pago directo (reloj y vencimiento de la base de datos). Solo la reserva del propio cliente. */
export async function consultarEstadoPagoDirecto(reservaId: string): Promise<{ ok: true; estado: EstadoPagoDirectoCliente } | { ok: false }> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(reservaId)) return { ok: false };
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("estado_pago_directo_cliente", { p_reserva_id: reservaId });
    if (error || !data || typeof data !== "object") return { ok: false };
    const j = data as Record<string, unknown>;
    const ms = (v: unknown) => (typeof v === "string" ? new Date(v).getTime() : null);
    const ahora = ms(j.ahora);
    if (ahora === null || Number.isNaN(ahora)) return { ok: false };
    return {
      ok: true,
      estado: {
        fase: (j.fase as FasePagoDirecto) ?? "OTRO",
        ahoraMs: ahora,
        expiraMs: ms(j.expira_at),
        comprobanteMs: ms(j.comprobante_at),
        horarioLiberado: j.horario_liberado === true,
        negocioSlug: typeof j.negocio_slug === "string" ? j.negocio_slug : null,
        negocioNombre: typeof j.negocio_nombre === "string" ? j.negocio_nombre : null,
      },
    };
  } catch {
    return { ok: false };
  }
}
