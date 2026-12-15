"use server";

import { resolverContexto } from "@/lib/auth/resolver-contexto";
import { traducirErrorPagos } from "@/lib/pagos-directos/errores";
import { ETIQUETA_MEDIO, normalizarMedio, type EntradaMedio, type TipoMedio } from "@/lib/pagos-directos/medios";
import { filaDeMedio, importarMediosHeredados } from "@/lib/pagos-directos/medios-servidor";
import { createClient } from "@/lib/supabase/server";
import { exigirOperativo, MENSAJE_RESTRINGIDA } from "@/lib/suscripcion/estado-operativo";
import { revalidatePath } from "next/cache";

type Resultado<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string };

/**
 * Zero Trust: el negocio sale SIEMPRE del contexto resuelto en el servidor, nunca del cliente. La CONFIGURACIÓN de cuentas
 * (medios, llaves, Nequi, plazo) es exclusiva del propietario (BARBERIA). La base de datos vuelve a exigirlo con RLS
 * (`is_barberia_de` o `is_supersu`), así que esta capa es defensa en profundidad.
 */
async function contextoDueno() {
  const contexto = await resolverContexto();
  if (!contexto.userId || contexto.rol !== "BARBERIA" || !contexto.negocioId) throw new Error("NO_AUTORIZADO");
  return { supabase: await createClient(), negocioId: contexto.negocioId, userId: contexto.userId };
}

/**
 * VERIFICAR pagos: propietario, o administrador / guardian a quien el propietario concedió `can_verify_direct_payments`
 * (migración 229). Aquí solo se descartan los roles que nunca pueden; el permiso real, la sede y la revocación inmediata
 * los decide la base (`puede_verificar_pago_directo`) en cada lectura y en cada RPC. Barbero y cliente nunca llegan.
 */
async function contextoVerificador() {
  const contexto = await resolverContexto();
  if (!contexto.userId || !contexto.negocioId || !["BARBERIA", "ADMIN", "GUARDIAN"].includes(contexto.rol)) throw new Error("NO_AUTORIZADO");
  const supabase = await createClient();
  const { data } = await supabase.rpc("puede_verificar_pago_directo", { p_negocio_id: contexto.negocioId, p_sede_id: contexto.rol === "GUARDIAN" ? (contexto.sedeId ?? undefined) : undefined });
  const esDueno = contexto.rol === "BARBERIA";
  if (!esDueno && data !== true) throw new Error("NO_AUTORIZADO");
  return { supabase, negocioId: contexto.negocioId, userId: contexto.userId, rol: contexto.rol, esDueno };
}

function falla(e: unknown): { ok: false; error: string } {
  return { ok: false, error: traducirErrorPagos(e instanceof Error ? e.message : "") };
}

// ── Medios de pago (exclusivo del propietario) ──────────────────────────────

/** Lo que ve el panel: SOLO datos enmascarados. El dato completo nunca viaja de vuelta al navegador del dueño ni del equipo. */
export interface MedioListado {
  id: string;
  tipo: TipoMedio;
  activo: boolean;
  titular: string | null;
  llaveTipo: string | null;
  entidad: string | null;
  cuentaTipo: string | null;
  mascara: string;
  qrUrl: string | null;
  instrucciones: string | null;
}

export interface MediosPago {
  medios: MedioListado[];
  /** Minutos que tiene el negocio para verificar un comprobante antes de que la cita se cancele (migración 223). */
  plazoVerificacionMin: number;
}

export async function obtenerMediosPago(): Promise<Resultado<MediosPago>> {
  try {
    const { supabase, negocioId } = await contextoDueno();
    await importarMediosHeredados(negocioId).catch(() => 0);
    const [{ data, error }, { data: ajustes }] = await Promise.all([
      supabase
        .from("negocio_medio_pago")
        .select("id, tipo, activo, titular, llave_tipo, entidad, cuenta_tipo, mascara, qr_path, instrucciones")
        .eq("negocio_id", negocioId)
        .order("orden")
        .order("created_at"),
      supabase.from("negocio_medio_pago_directo").select("plazo_verificacion_min").eq("negocio_id", negocioId).maybeSingle(),
    ]);
    if (error) return { ok: false, error: "No pudimos cargar tus medios de pago." };
    const medios: MedioListado[] = [];
    for (const m of data ?? []) {
      let qrUrl: string | null = null;
      if (m.qr_path) {
        const { data: firmada } = await supabase.storage.from("pagos-directos").createSignedUrl(m.qr_path, 3600);
        qrUrl = firmada?.signedUrl ?? null;
      }
      medios.push({
        id: m.id, tipo: m.tipo as TipoMedio, activo: m.activo, titular: m.titular, llaveTipo: m.llave_tipo, entidad: m.entidad,
        cuentaTipo: m.cuenta_tipo, mascara: m.mascara ?? "", qrUrl, instrucciones: m.instrucciones,
      });
    }
    return { ok: true, data: { medios, plazoVerificacionMin: ajustes?.plazo_verificacion_min ?? 60 } };
  } catch (e) {
    return falla(e);
  }
}

/**
 * Crea o reemplaza un medio. `valor` vacío al editar conserva el dato cifrado que ya existe (el dueño nunca recibe el dato
 * completo de vuelta). Los datos sensibles se cifran aquí, antes de llegar a la base.
 */
export async function guardarMedio(entrada: EntradaMedio & { id?: string; activo: boolean }): Promise<Resultado<{ id: string }>> {
  try {
    const { supabase, negocioId, userId } = await contextoDueno();
    const op = await exigirOperativo(negocioId);
    if (!op.ok) return { ok: false, error: MENSAJE_RESTRINGIDA };
    if (entrada.tipo === "QR") return { ok: false, error: "El QR se sube desde su propio botón." };

    let previo: { id: string; tipo: string } | null = null;
    if (entrada.id) {
      const { data } = await supabase.from("negocio_medio_pago").select("id, tipo").eq("id", entrada.id).eq("negocio_id", negocioId).maybeSingle();
      if (!data) return { ok: false, error: "No encontramos ese medio de pago." };
      previo = data;
      if (previo.tipo !== entrada.tipo) return { ok: false, error: "No se puede cambiar el tipo de un medio. Crea uno nuevo." };
    }
    // Editar sin escribir el dato: solo cambian titular, instrucciones y estado; el dato cifrado se conserva.
    if (previo && !limpioVacio(entrada.valor)) {
      const { error } = await supabase
        .from("negocio_medio_pago")
        .update({ titular: limpioVacio(entrada.titular) ? entrada.titular!.trim().slice(0, 80) : null, instrucciones: limpioVacio(entrada.instrucciones) ? entrada.instrucciones!.trim().slice(0, 500) : null, activo: entrada.activo, updated_by: userId })
        .eq("id", previo.id)
        .eq("negocio_id", negocioId);
      if (error) return { ok: false, error: "No pudimos guardar el medio. Revisa que esté completo antes de activarlo." };
      revalidatePath("/panel/pagos");
      return { ok: true, data: { id: previo.id } };
    }

    const m = normalizarMedio(entrada);
    if (!m.ok) return { ok: false, error: m.error };
    const fila = { ...filaDeMedio(m), activo: entrada.activo, updated_by: userId };
    if (previo) {
      const { error } = await supabase.from("negocio_medio_pago").update(fila).eq("id", previo.id).eq("negocio_id", negocioId);
      if (error) return { ok: false, error: "No pudimos guardar el medio. Revisa los datos e intenta de nuevo." };
      revalidatePath("/panel/pagos");
      return { ok: true, data: { id: previo.id } };
    }
    const { data: creado, error } = await supabase.from("negocio_medio_pago").insert({ ...fila, negocio_id: negocioId }).select("id").single();
    if (error || !creado) {
      const duplicado = error?.code === "23505";
      return { ok: false, error: duplicado ? `Ya tienes un ${ETIQUETA_MEDIO[entrada.tipo]} registrado. Edítalo en lugar de crear otro.` : "No pudimos guardar el medio. Revisa los datos e intenta de nuevo." };
    }
    revalidatePath("/panel/pagos");
    return { ok: true, data: { id: creado.id } };
  } catch (e) {
    return falla(e);
  }
}

function limpioVacio(v: string | undefined) {
  return (v ?? "").trim() !== "";
}

export async function alternarMedio(id: string, activo: boolean): Promise<Resultado> {
  try {
    const { supabase, negocioId, userId } = await contextoDueno();
    if (activo) {
      const op = await exigirOperativo(negocioId);
      if (!op.ok) return { ok: false, error: MENSAJE_RESTRINGIDA };
    }
    const { error } = await supabase.from("negocio_medio_pago").update({ activo, updated_by: userId }).eq("id", id).eq("negocio_id", negocioId);
    if (error) return { ok: false, error: "No pudimos cambiar el estado. Un medio incompleto no se puede activar." };
    revalidatePath("/panel/pagos");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

export async function eliminarMedio(id: string): Promise<Resultado> {
  try {
    const { supabase, negocioId } = await contextoDueno();
    const { data: previo } = await supabase.from("negocio_medio_pago").select("qr_path").eq("id", id).eq("negocio_id", negocioId).maybeSingle();
    const { error } = await supabase.from("negocio_medio_pago").delete().eq("id", id).eq("negocio_id", negocioId);
    if (error) return { ok: false, error: "No pudimos eliminar el medio." };
    if (previo?.qr_path) await supabase.storage.from("pagos-directos").remove([previo.qr_path]);
    revalidatePath("/panel/pagos");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

export async function guardarPlazoVerificacion(minutos: number): Promise<Resultado> {
  try {
    const { supabase, negocioId, userId } = await contextoDueno();
    if (!Number.isInteger(minutos) || minutos < 15 || minutos > 1440) return { ok: false, error: "El plazo para verificar debe estar entre 15 minutos y 24 horas." };
    const { error } = await supabase.from("negocio_medio_pago_directo").upsert(
      { negocio_id: negocioId, plazo_verificacion_min: minutos, updated_by: userId, updated_at: new Date().toISOString() },
      { onConflict: "negocio_id" }
    );
    if (error) return { ok: false, error: "No pudimos guardar el plazo." };
    revalidatePath("/panel/pagos");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

/** Sube el QR (imagen ya comprimida en el navegador) al bucket privado; crea o reemplaza el medio QR del negocio. */
export async function subirQrPago(dataUrl: string): Promise<Resultado> {
  try {
    const { supabase, negocioId, userId } = await contextoDueno();
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) return { ok: false, error: "Usa una imagen PNG, JPG o WebP." };
    const [, mime, base64] = match;
    const bytes = Buffer.from(base64, "base64");
    if (bytes.byteLength > 2 * 1024 * 1024) return { ok: false, error: "El QR no puede superar 2 MB." };
    const firmaOk =
      (mime === "image/png" && bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) ||
      (mime === "image/jpeg" && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) ||
      (mime === "image/webp" && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP");
    if (!firmaOk) return { ok: false, error: "El archivo no es una imagen válida." };

    const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
    const ruta = `${negocioId}/qr/qr-${Date.now()}.${ext}`;
    const { error: eUp } = await supabase.storage.from("pagos-directos").upload(ruta, bytes, { contentType: mime });
    if (eUp) return { ok: false, error: "No pudimos subir el QR. Intenta de nuevo." };

    const { data: previo } = await supabase.from("negocio_medio_pago").select("id, qr_path").eq("negocio_id", negocioId).eq("tipo", "QR").maybeSingle();
    const { error } = previo
      ? await supabase.from("negocio_medio_pago").update({ qr_path: ruta, mascara: "Código QR", updated_by: userId }).eq("id", previo.id).eq("negocio_id", negocioId)
      : await supabase.from("negocio_medio_pago").insert({ negocio_id: negocioId, tipo: "QR", qr_path: ruta, mascara: "Código QR", activo: false, updated_by: userId });
    if (error) {
      await supabase.storage.from("pagos-directos").remove([ruta]);
      return { ok: false, error: "No pudimos guardar el QR. Intenta de nuevo." };
    }
    if (previo?.qr_path) await supabase.storage.from("pagos-directos").remove([previo.qr_path]);
    revalidatePath("/panel/pagos");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

// ── Bandeja "Pagos por revisar" ─────────────────────────────────────────────

export interface PagoPorRevisar {
  id: string;
  reservaId: string;
  estadoReserva: string;
  horaInicio: string;
  clienteNombre: string;
  montoEsperado: number;
  montoReportado: number;
  referencia: string | null;
  /** Medio con el que dijo pagar el cliente, enmascarado («Nequi •••• 2233») y su referencia de transacción. */
  medio: string | null;
  referenciaTransaccion: string | null;
  /** Vence la verificación: pasada esta hora la cita se cancela sola (60 min por defecto). */
  venceEn: string | null;
  comprobanteUrl: string | null;
  comprobanteEsPdf: boolean;
  /** El servidor comprobó que el archivo existe y que su hash coincide (migración 224). */
  comprobanteVerificadoServidor: boolean;
  creadoEn: string;
  /** ANTICIPO o TOTAL: el importe esperado lo fijó el servidor al registrar el pago. */
  tipoPago: "ANTICIPO" | "TOTAL" | null;
  /** El importe informado no coincide con el esperado: solo el propietario puede resolverlo; los demás NO pueden confirmar. */
  requiereRevisionMonto: boolean;
  sedeNombre: string | null;
  /** Hora del servidor al consultar: el reloj de la pantalla se corrige con ella (no se confía en el del navegador). */
  ahoraServidorMs: number;
  /** Quién está revisando este pago ahora (informativo; la confirmación sigue siendo atómica en la base). */
  revision: { nombre: string; expiraMs: number; mia: boolean } | null;
  /** Solo el propietario ve «Resolver diferencia». */
  puedeResolverMonto: boolean;
}

export async function listarPagosPorRevisar(): Promise<Resultado<PagoPorRevisar[]>> {
  try {
    const { supabase, negocioId, esDueno } = await contextoVerificador();
    const { data, error } = await supabase
      .from("pago_reserva")
      .select("id, reserva_id, monto_esperado, monto_reportado, tipo_pago, requiere_revision_monto, referencia_corta, medio_tipo, medio_mascara, referencia_transaccion, comprobante_url, comprobante_verificado_at, created_at, reserva:reserva_id (hora_inicio, estado, expira_at, sede_id, sede:sede_id (nombre), cliente:cliente_id (nombre))")
      .eq("negocio_id", negocioId)
      .eq("estado", "REPORTADO")
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) return { ok: false, error: "No pudimos cargar los pagos por revisar." };
    // Embebidos reserva→cliente: el cliente de tipos los infiere como objeto, no lista (FK muchos-a-uno).
    const todas = (data ?? []) as unknown as {
      id: string; reserva_id: string; monto_esperado: number; monto_reportado: number; referencia_corta: string | null; tipo_pago: string | null; requiere_revision_monto: boolean;
      medio_tipo: string | null; medio_mascara: string | null; referencia_transaccion: string | null;
      comprobante_url: string | null; comprobante_verificado_at: string | null; created_at: string;
      reserva: { hora_inicio: string; estado: string; expira_at: string | null; sede_id: string; sede: { nombre: string } | null; cliente: { nombre: string } | null } | null;
    }[];
    // Alcance por sede: la base decide por cada sede (propietario y administrador con permiso: todas; guardian: la suya).
    const sedes = [...new Set(todas.map((p) => p.reserva?.sede_id).filter((x): x is string => !!x))];
    const permitidas = new Set<string>();
    for (const sede of sedes) {
      const { data: ok } = await supabase.rpc("puede_verificar_pago_directo", { p_negocio_id: negocioId, p_sede_id: sede });
      if (ok === true) permitidas.add(sede);
    }
    const filas = todas.filter((p) => p.reserva && permitidas.has(p.reserva.sede_id));
    const rutas = filas.map((p) => p.comprobante_url).filter((r): r is string => !!r);
    const firmadas = new Map<string, string>();
    if (rutas.length > 0) {
      const { data: urls } = await supabase.storage.from("pagos-directos").createSignedUrls(rutas, 900);
      for (const u of urls ?? []) if (u.path && u.signedUrl) firmadas.set(u.path, u.signedUrl);
    }
    const { data: revs } = await supabase.rpc("revisiones_pagos_activas");
    const porPago = new Map((revs ?? []).map((r) => [r.pago_id, r]));
    const ahoraServidorMs = Date.now();
    return {
      ok: true,
      data: filas.map((p) => ({
        id: p.id,
        reservaId: p.reserva_id,
        estadoReserva: p.reserva?.estado ?? "",
        horaInicio: p.reserva?.hora_inicio ?? p.created_at,
        clienteNombre: p.reserva?.cliente?.nombre ?? "Cliente",
        montoEsperado: Number(p.monto_esperado),
        montoReportado: Number(p.monto_reportado),
        referencia: p.referencia_corta,
        medio: p.medio_tipo ? `${ETIQUETA_MEDIO[p.medio_tipo as TipoMedio] ?? p.medio_tipo}${p.medio_mascara ? ` ${p.medio_mascara}` : ""}` : null,
        referenciaTransaccion: p.referencia_transaccion,
        venceEn: p.reserva?.expira_at ?? null,
        comprobanteUrl: p.comprobante_url ? (firmadas.get(p.comprobante_url) ?? null) : null,
        comprobanteEsPdf: Boolean(p.comprobante_url?.toLowerCase().endsWith(".pdf")),
        comprobanteVerificadoServidor: Boolean(p.comprobante_verificado_at),
        creadoEn: p.created_at,
        tipoPago: p.tipo_pago === "TOTAL" ? "TOTAL" as const : p.tipo_pago === "ANTICIPO" ? "ANTICIPO" as const : null,
        requiereRevisionMonto: p.requiere_revision_monto === true || Number(p.monto_reportado) !== Number(p.monto_esperado),
        sedeNombre: p.reserva?.sede?.nombre ?? null,
        ahoraServidorMs,
        revision: porPago.has(p.id) ? { nombre: porPago.get(p.id)!.nombre ?? "otra persona", expiraMs: new Date(porPago.get(p.id)!.expira_at).getTime(), mia: porPago.get(p.id)!.mia } : null,
        puedeResolverMonto: esDueno,
      })),
    };
  } catch (e) {
    return falla(e);
  }
}

/** Cuántos comprobantes esperan al usuario actual (solo los de su alcance). 0 si no puede verificar. */
export async function contarPagosPorRevisar(negocioId: string): Promise<number> {
  try {
    const contexto = await contextoVerificador();
    if (contexto.negocioId !== negocioId) return 0;
    const r = await listarPagosPorRevisar();
    return r.ok ? r.data.length : 0;
  } catch {
    return 0;
  }
}

// ── Verificar / rechazar: propietario o verificador autorizado (la RPC lo vuelve a exigir) ─

export async function verificarPago(pagoId: string): Promise<Resultado> {
  try {
    const { supabase } = await contextoVerificador();
    const { error } = await supabase.rpc("verificar_pago_reserva", { p_pago_id: pagoId });
    if (error) return falla(new Error(error.message));
    revalidatePath("/panel/pagos");
    revalidatePath("/panel");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

/** «Estoy revisando este pago»: asignación informativa de 5 min (renovable). No confirma nada. */
export async function tomarRevisionPago(pagoId: string): Promise<Resultado<{ nombre: string; expiraMs: number }>> {
  try {
    const { supabase } = await contextoVerificador();
    const { data, error } = await supabase.rpc("tomar_revision_pago", { p_pago_id: pagoId });
    if (error) {
      if (error.message.includes("REVISION_EN_CURSO")) {
        const nombre = error.message.split("REVISION_EN_CURSO:")[1]?.trim() || "otra persona";
        return { ok: false, error: `${nombre} ya está revisando este pago.` };
      }
      return falla(new Error(error.message));
    }
    const d = data as { nombre?: string; expira_at?: string } | null;
    return { ok: true, data: { nombre: d?.nombre ?? "", expiraMs: d?.expira_at ? new Date(d.expira_at).getTime() : Date.now() + 300_000 } };
  } catch (e) {
    return falla(e);
  }
}

export async function soltarRevisionPago(pagoId: string): Promise<Resultado> {
  try {
    const { supabase } = await contextoVerificador();
    const { error } = await supabase.rpc("soltar_revision_pago", { p_pago_id: pagoId });
    if (error) return falla(new Error(error.message));
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

/** Excepción de importe: SOLO el propietario (contextoDueno + is_barberia_de en la base). Exige el monto realmente recibido y un motivo. */
export async function resolverExcepcionMonto(pagoId: string, montoRecibido: number, motivo: string): Promise<Resultado> {
  try {
    const { supabase } = await contextoDueno();
    if (!Number.isFinite(montoRecibido) || montoRecibido <= 0) return { ok: false, error: traducirErrorPagos("MONTO_INVALIDO") };
    const { error } = await supabase.rpc("resolver_excepcion_monto_pago", { p_pago_id: pagoId, p_monto_recibido: Math.round(montoRecibido), p_motivo: motivo.trim() });
    if (error) return falla(new Error(error.message));
    revalidatePath("/panel/pagos");
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

export async function anularCitaPorPago(reservaId: string, motivo: string): Promise<Resultado> {
  try {
    const { supabase } = await contextoVerificador();
    const { error } = await supabase.rpc("anular_cita_por_pago_invalido", { p_reserva_id: reservaId, p_motivo: motivo });
    if (error) return falla(new Error(error.message));
    revalidatePath("/panel/pagos");
    revalidatePath("/panel/agenda");
    return { ok: true };
  } catch (e) {
    return falla(e);
  }
}

export async function marcarPagoNoRecibido(pagoId: string, motivo: string): Promise<Resultado<{ saldo: number }>> {
  try {
    const { supabase } = await contextoDueno();
    const { data, error } = await supabase.rpc("marcar_pago_no_recibido_post_cita", { p_pago_id: pagoId, p_motivo: motivo });
    if (error) return falla(new Error(error.message));
    revalidatePath("/panel/pagos");
    revalidatePath("/panel/crm");
    return { ok: true, data: { saldo: Number(data ?? 0) } };
  } catch (e) {
    return falla(e);
  }
}

export async function ajustarSaldoCliente(
  clienteId: string, nuevoSaldo: number, motivo: string, tipo: "AJUSTE" | "ABONO" | "CONDONACION"
): Promise<Resultado<{ saldo: number }>> {
  try {
    const { supabase, negocioId } = await contextoDueno();
    if (!Number.isFinite(nuevoSaldo) || nuevoSaldo < 0) return { ok: false, error: "El saldo no puede ser negativo." };
    const { data, error } = await supabase.rpc("ajustar_saldo_pendiente_cliente", {
      p_negocio_id: negocioId, p_cliente_id: clienteId, p_nuevo_saldo: nuevoSaldo, p_motivo: motivo, p_tipo: tipo,
    });
    if (error) return falla(new Error(error.message));
    revalidatePath("/panel/crm");
    return { ok: true, data: { saldo: Number(data ?? nuevoSaldo) } };
  } catch (e) {
    return falla(e);
  }
}

/** Saldo pendiente de un cliente en ESTE negocio (para el CRM). */
export async function obtenerSaldoCliente(clienteId: string): Promise<number> {
  try {
    const contexto = await resolverContexto();
    if (!contexto.userId || !contexto.negocioId || (contexto.rol !== "BARBERIA" && contexto.rol !== "GUARDIAN")) return 0;
    const supabase = await createClient();
    const { data } = await supabase.rpc("saldo_pendiente_cliente", { p_negocio_id: contexto.negocioId, p_cliente_id: clienteId });
    return Number(data ?? 0);
  } catch {
    return 0;
  }
}
