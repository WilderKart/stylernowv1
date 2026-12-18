"use server";

import { crearPreferenciaDePago } from "@/lib/pagos/cobro";
import { sincronizarPago } from "@/lib/pagos/sincronizar";
import { CobroWompiNoDisponible, crearCheckoutWompi, sincronizarWompi } from "@/lib/pagos/wompi/servicio";
import { MENSAJES_COMPROBANTE, marcarComprobanteVerificado, verificarComprobanteEnServidor } from "@/lib/pagos-directos/comprobante";
import { traducirErrorPagos } from "@/lib/pagos-directos/errores";
import { createClient } from "@/lib/supabase/server";

/** Base pública del sitio, usada por back_urls y notification_url de la pasarela. */
function urlSitio() {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** ISO 8601 con offset explícito: Mercado Pago no acepta el sufijo "Z". */
function isoConOffset(fecha: string) {
  return new Date(fecha).toISOString().replace("Z", "+00:00");
}

export type ResultadoInicioPago =
  | { ok: true; url: string; pagoId: string; expiraAt: string | null }
  | { ok: false; mensaje: string; yaPagada?: boolean; expirada?: boolean };

/**
 * POST /v1/reservas/{id}/pagos/sena (05-API/04_Payments.md).
 *
 * No cobra: crea el `pago` en PENDIENTE y devuelve la URL del checkout. El paso a
 * APROBADO ocurre únicamente por confirmación de la pasarela, nunca por esta respuesta.
 */
export async function iniciarPagoSena(
  reservaId: string,
  aceptaPolitica: boolean
): Promise<ResultadoInicioPago> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, mensaje: "Inicia sesión para completar el pago." };

  // Aceptación expresa de la política de cancelación (Directiva §8). La evidencia (texto,
  // números, versión de términos, zona horaria) la arma la base de datos desde el negocio;
  // del navegador solo se recibe la decisión del usuario autenticado. Sin ella, la base
  // de datos rechaza crear el pago (trigger `trg_pago_sena_exige_aceptacion`).
  if (aceptaPolitica !== true) {
    return { ok: false, mensaje: "Debes aceptar la política de cancelación para pagar el anticipo." };
  }
  const { error: errorAceptacion } = await supabase.rpc("aceptar_politica_reserva", {
    p_reserva_id: reservaId,
  });
  if (errorAceptacion) {
    if (errorAceptacion.message.includes("RESERVA_NO_PAGABLE")) {
      return { ok: false, mensaje: "El bloqueo temporal de tu turno terminó. Vamos a revisar si el horario sigue disponible.", expirada: true };
    }
    return { ok: false, mensaje: "No pudimos registrar tu aceptación. Intenta de nuevo." };
  }

  const { data: pago, error } = await supabase.rpc("crear_pago_sena", {
    p_reserva_id: reservaId,
  });

  if (error) {
    if (error.message.includes("PAGO_YA_PROCESADO")) {
      return { ok: false, mensaje: "Esta reserva ya está pagada.", yaPagada: true };
    }
    if (error.message.includes("RESERVA_NO_PAGABLE")) {
      return {
        ok: false,
        mensaje: "El bloqueo temporal de tu turno terminó. Vamos a revisar si el horario sigue disponible.",
        expirada: true,
      };
    }
    if (error.message.includes("NEGOCIO_SIN_CUENTA_PAGO")) {
      return { ok: false, mensaje: "Este negocio todavía no recibe pagos en línea. Contáctalo para confirmar tu cita." };
    }
    if (error.message.includes("POLITICA_NO_ACEPTADA")) {
      return { ok: false, mensaje: "Debes aceptar la política de cancelación para pagar el anticipo." };
    }
    return { ok: false, mensaje: "No pudimos iniciar el pago. Intenta de nuevo." };
  }
  if (!pago) return { ok: false, mensaje: "No se pudo iniciar el cobro." };

  // Datos de presentación del checkout (el monto ya lo fijó la base, no el cliente).
  const { data: reserva } = await supabase
    .from("reserva")
    .select("expira_at, negocio:negocio_id (nombre)")
    .eq("id", reservaId)
    .single();

  const nombreNegocio =
    (reserva?.negocio as { nombre: string } | null)?.nombre ?? "StylerNow";

  const sitio = urlSitio();

  try {
    // Wompi (credenciales propias de la barbería): el Web Checkout oficial cobra tarjeta, PSE y Nequi; el dinero va a la cuenta de la barbería.
    if ((pago as { pasarela?: string | null }).pasarela === "WOMPI") {
      const w = await crearCheckoutWompi({
        pagoId: pago.id,
        emailPagador: user.email,
        urlRetorno: `${sitio}/api/pagos/wompi/retorno/${reservaId}`,
        expiraEn: reserva?.expira_at ?? null,
      });
      return { ok: true, url: w.url, pagoId: pago.id, expiraAt: reserva?.expira_at ?? null };
    }
    // Se cobra con el token de la cuenta de Mercado Pago DEL NEGOCIO (migración 119): el
    // anticipo nunca entra a la cuenta de StylerNow. Monto y comisión los fijó la base.
    const preferencia = await crearPreferenciaDePago({
      pagoId: pago.id,
      titulo: `Anticipo · ${nombreNegocio}`,
      emailPagador: user.email,
      urlRetorno: `${sitio}/reserva/${reservaId}?desde=pago`,
      expiraEn: reserva?.expira_at ? isoConOffset(reserva.expira_at) : null,
    });

    return {
      ok: true,
      url: preferencia.url,
      pagoId: pago.id,
      expiraAt: reserva?.expira_at ?? null,
    };
  } catch (e) {
    return {
      ok: false,
      mensaje: e instanceof CobroWompiNoDisponible || e instanceof Error ? e.message : "La pasarela no respondió. Intenta de nuevo.",
    };
  }
}

export type EstadoPago = {
  reserva: "PENDIENTE_PAGO" | "CONFIRMADA" | "CANCELADA" | "OTRO";
  pago: "PENDIENTE" | "APROBADO" | "RECHAZADO" | "SIN_PAGO";
  detalle: string | null;
};

/**
 * Polling de la pantalla de pago. La confirmación de la pasarela es asíncrona
 * (02-UX/06_Payments.md): además de leer el estado local, reconcilia contra la API
 * para no depender de que el webhook haya llegado.
 */
export async function consultarEstadoPago(reservaId: string): Promise<EstadoPago> {
  const supabase = await createClient();

  const { data: reserva } = await supabase
    .from("reserva")
    .select("id, estado, cancelado_motivo")
    .eq("id", reservaId)
    .maybeSingle();

  if (!reserva) return { reserva: "OTRO", pago: "SIN_PAGO", detalle: null };

  const { data: pagos } = await supabase
    .from("pago")
    .select("id, estado, pasarela")
    .eq("reserva_id", reservaId)
    .eq("tipo", "SENA")
    .order("created_at", { ascending: false });

  const pago = pagos?.[0];

  if (pago && pago.estado === "PENDIENTE") {
    try {
      if (pago.pasarela === "WOMPI") await sincronizarWompi(pago.id);
      else await sincronizarPago(pago.id);
      return consultarEstadoLocal(reservaId);
    } catch (e) {
      console.error("[pago] no se pudo reconciliar con la pasarela", e);
    }
  }

  return {
    reserva:
      reserva.estado === "PENDIENTE_PAGO" ||
      reserva.estado === "CONFIRMADA" ||
      reserva.estado === "CANCELADA"
        ? reserva.estado
        : "OTRO",
    pago: pago
      ? pago.estado === "APROBADO" || pago.estado === "RECHAZADO"
        ? pago.estado
        : "PENDIENTE"
      : "SIN_PAGO",
    detalle: reserva.cancelado_motivo,
  };
}

/** Relectura tras reconciliar, sin volver a llamar a la pasarela. */
async function consultarEstadoLocal(reservaId: string): Promise<EstadoPago> {
  const supabase = await createClient();

  const [{ data: reserva }, { data: pagos }] = await Promise.all([
    supabase.from("reserva").select("estado, cancelado_motivo").eq("id", reservaId).maybeSingle(),
    supabase
      .from("pago")
      .select("estado")
      .eq("reserva_id", reservaId)
      .eq("tipo", "SENA")
      .order("created_at", { ascending: false }),
  ]);

  const pago = pagos?.[0];

  return {
    reserva:
      reserva?.estado === "PENDIENTE_PAGO" ||
      reserva?.estado === "CONFIRMADA" ||
      reserva?.estado === "CANCELADA"
        ? reserva.estado
        : "OTRO",
    pago: pago
      ? pago.estado === "APROBADO" || pago.estado === "RECHAZADO"
        ? pago.estado
        : "PENDIENTE"
      : "SIN_PAGO",
    detalle: reserva?.cancelado_motivo ?? null,
  };
}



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
