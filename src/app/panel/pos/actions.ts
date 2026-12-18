"use server";

import { avisoPorFallosDePipeline } from "@/lib/pipeline/fallos";
import { MENSAJE_RESTRINGIDA } from "@/lib/suscripcion/estado-operativo";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

type Resultado<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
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
  NO_AUTORIZADO: "No tienes permiso para cobrar esta reserva.",
  RESERVA_NO_ENCONTRADA: "No encontramos esa reserva.",
  RESERVA_NO_COMPLETABLE: "Esta reserva ya fue cobrada o no está confirmada.",
  PRODUCTO_NO_DISPONIBLE: "Uno de los productos elegidos ya no está disponible.",
  METODO_PAGO_INVALIDO: "Elige un método de pago válido.",
  MONTO_INVALIDO: "Revisa los montos ingresados.",
  GIFT_CARD_NO_ENCONTRADA: "No encontramos ninguna Gift Card con ese código.",
  PIN_INCORRECTO: "El PIN no es correcto.",
  DEMASIADOS_INTENTOS: "Demasiados intentos con PIN incorrecto. Esta Gift Card queda bloqueada 15 minutos.",
  YA_CANJEADA: "Esa Gift Card ya fue canjeada.",
  GIFT_CARD_NO_DISPONIBLE: "Esa Gift Card no está disponible para canjear.",
  GIFT_CARD_VENCIDA: "Esa Gift Card ya venció.",
  PLAN_NO_INCLUYE_POS_COMPLETO: "Tu plan incluye la caja básica. Vender productos desde el POS está en Studio, Prestige y Signature. Cobra solo el servicio o consulta el plan superior.",
  PLAN_NO_INCLUYE_PUNTOS: "Canjear puntos en el cobro no está incluido en tu plan. Consulta el plan superior.",
  PLAN_NO_INCLUYE_PAGOS_MIXTOS: "Dividir un cobro entre varios medios está en Studio, Prestige y Signature. Elige un solo medio o consulta el plan superior.",
  PLAN_NO_INCLUYE_DEVOLUCIONES: "Las devoluciones desde el POS están en Studio, Prestige y Signature. Consulta el plan superior.",
  PAGOS_NO_CUADRAN: "Los montos por medio no suman exactamente el saldo a cobrar. Revisa los valores y vuelve a intentar; no se registró ningún cobro.",
  PAGOS_INVALIDOS: "Un cobro mixto necesita exactamente dos medios con su valor.",
  PAGO_DUPLICADO: "No repitas el mismo medio de pago: usa efectivo y datáfono, uno de cada uno.",
  SIN_SALDO_PARA_DIVIDIR: "No hay saldo por cobrar, así que no hay nada que dividir entre medios.",
  RESERVA_NO_COMPLETADA: "Solo se puede devolver una venta que ya fue cobrada.",
  DEVOLUCION_EXCEDE_COBRADO: "La devolución supera lo que se cobró y aún no se ha devuelto.",
  MONTO_TOTAL_NO_COINCIDE: "Una devolución total debe ser por todo lo que falta por devolver.",
  CANTIDAD_DEVUELTA_EXCEDE: "Estás devolviendo más unidades de las que se vendieron.",
  MOTIVO_REQUERIDO: "Escribe el motivo (mínimo 5 letras).",
  CLAVE_IDEMPOTENCIA_REQUERIDA: "Falta la clave que evita duplicar la devolución.",
  ITEMS_INVALIDOS: "Revisa los productos devueltos.",
  DEVOLUCION_INMUTABLE: "Una devolución confirmada no se puede editar ni borrar.",
};

function traducirError(mensaje: string) {
  const clave = Object.keys(MENSAJES_ERROR).find((k) => mensaje.includes(k));
  return clave ? MENSAJES_ERROR[clave] : mensaje;
}

// ── Productos ─────────────────────────────────────────────────────────────

export interface ProductoPOS {
  id: string;
  nombre: string;
  precio: number;
  estado: "ACTIVO" | "INACTIVO";
}

export async function listarProductos(negocioId: string): Promise<Resultado<ProductoPOS[]>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase
      .from("producto")
      .select("id, nombre, precio, estado")
      .eq("negocio_id", negocioId)
      .order("estado")
      .order("nombre");
    if (error) return { ok: false, error: error.message };
    return { ok: true, data: data ?? [] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function crearProducto(negocioId: string, nombre: string, precio: number): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    if (!nombre.trim()) return { ok: false, error: "El nombre no puede estar vacío." };
    if (precio < 0) return { ok: false, error: "El precio no puede ser negativo." };
    const { error } = await supabase.from("producto").insert({ negocio_id: negocioId, nombre: nombre.trim(), precio });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/panel/pos/productos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function actualizarProducto(id: string, nombre: string, precio: number): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    if (!nombre.trim()) return { ok: false, error: "El nombre no puede estar vacío." };
    if (precio < 0) return { ok: false, error: "El precio no puede ser negativo." };
    const { error } = await supabase.from("producto").update({ nombre: nombre.trim(), precio }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/panel/pos/productos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function cambiarEstadoProducto(id: string, activar: boolean): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await supabase.from("producto").update({ estado: activar ? "ACTIVO" : "INACTIVO" }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/panel/pos/productos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Reservas listas para cobrar ─────────────────────────────────────────

export interface ReservaParaCobrar {
  id: string;
  horaInicio: string;
  clienteId: string;
  clienteNombre: string;
  staffNombre: string | null;
  servicios: string;
  montoTotal: number;
  /** Anticipo que se descuenta: el monto REPORTADO si hay pago directo vigente; si no, el anticipo del motor. */
  montoSena: number;
  /** Saldo pendiente anterior del cliente en ESTE negocio (se suma al cobro y se liquida al completar). */
  saldoPendiente: number;
  pagoDirecto: { estado: "REPORTADO" | "VERIFICADO" | "RECHAZADO"; monto: number } | null;
}

export async function listarReservasParaCobrar(negocioId: string, sedeId?: string | null): Promise<Resultado<ReservaParaCobrar[]>> {
  try {
    const { supabase } = await usuarioActual();
    const inicioDia = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" })}T00:00:00-05:00`).toISOString();

    let q = supabase
      .from("reserva")
      .select(
        `id, hora_inicio, monto_total, monto_sena,
         cliente:cliente_id (id, nombre),
         staff:staff_id (nombre),
         reserva_servicio (servicio:servicio_id (nombre))`
      )
      .eq("negocio_id", negocioId)
      .in("estado", ["CONFIRMADA", "EN_CURSO"])
      .lte("hora_inicio", new Date().toISOString())
      .gte("hora_inicio", inicioDia)
      .order("hora_inicio", { ascending: true });
    if (sedeId) q = q.eq("sede_id", sedeId);

    const { data, error } = await q;
    if (error) return { ok: false, error: error.message };

    const ids = (data ?? []).map((r) => r.id);
    const clientes = [...new Set((data ?? []).map((r) => (r.cliente as unknown as { id: string } | null)?.id).filter((x): x is string => !!x))];
    const pagos = new Map<string, { estado: "REPORTADO" | "VERIFICADO" | "RECHAZADO"; monto: number }>();   // monto: lo CONFIRMADO por el negocio (0 si aún no se verificó)
    const saldos = new Map<string, number>();
    if (ids.length > 0) {
      const rp = await supabase.from("pago_reserva").select("reserva_id, estado, monto_reportado, monto_confirmado").eq("negocio_id", negocioId).eq("metodo", "TRANSFERENCIA_DIRECTA").in("reserva_id", ids).order("created_at", { ascending: true });
      for (const p of rp.data ?? []) pagos.set(p.reserva_id, { estado: p.estado as "REPORTADO" | "VERIFICADO" | "RECHAZADO", monto: p.estado === "VERIFICADO" ? Number(p.monto_confirmado ?? p.monto_reportado) : 0 });
      const rs = await supabase.from("cliente_saldo_pendiente").select("cliente_id, saldo_actual").eq("negocio_id", negocioId).in("cliente_id", clientes);
      for (const x of rs.data ?? []) saldos.set(x.cliente_id, Number(x.saldo_actual));
    }

    return {
      ok: true,
      data: (data ?? []).map((r) => ({
        id: r.id,
        horaInicio: r.hora_inicio,
        clienteId: (r.cliente as unknown as { id: string; nombre: string } | null)?.id ?? "",
        clienteNombre: (r.cliente as unknown as { id: string; nombre: string } | null)?.nombre ?? "Cliente",
        staffNombre: (r.staff as unknown as { nombre: string } | null)?.nombre ?? null,
        montoTotal: r.monto_total,
        // Misma regla que la base (_anticipo_descontado_reserva, migración 229): solo un pago VERIFICADO descuenta; un comprobante cargado (REPORTADO) o rechazado no es dinero recibido.
        montoSena: pagos.get(r.id) ? Math.min(pagos.get(r.id)!.monto, r.monto_total) : r.monto_sena,
        saldoPendiente: saldos.get((r.cliente as unknown as { id: string } | null)?.id ?? "") ?? 0,
        pagoDirecto: pagos.get(r.id) ?? null,
        servicios: (r.reserva_servicio ?? [])
          .map((rs) => (rs.servicio as unknown as { nombre: string } | null)?.nombre)
          .filter(Boolean)
          .join(" + "),
      })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function obtenerPuntosDisponibles(negocioId: string, clienteId: string): Promise<Resultado<number>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase
      .from("punto_fidelizacion")
      .select("cantidad_disponible")
      .eq("negocio_id", negocioId)
      .eq("cliente_id", clienteId)
      .gt("fecha_expiracion", new Date().toISOString());
    if (error) return { ok: false, error: error.message };
    return { ok: true, data: (data ?? []).reduce((acc, p) => acc + p.cantidad_disponible, 0) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Gift Cards (ADR-014, Fase B: "canje únicamente desde POS") ────────────
// Acredita el saldo TOTAL de la Gift Card al StylerWallet del Cliente
// presente — acción independiente del cobro de una Reserva puntual (el
// Cliente puede venir solo a canjear su Gift Card sin comprar nada más
// en el momento). Gastar ese saldo de StylerWallet dentro de una venta de
// POS todavía no está conectado — ver docs/TECH_DEBT_REGISTER.md.
export async function canjearGiftCardEnPos(codigo: string, pin: string, clienteId: string): Promise<Resultado<{ montoAcreditado: number }>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("redimir_gift_card_pos", { p_codigo: codigo.trim(), p_pin: pin.trim(), p_cliente_id: clienteId });
    if (error) return { ok: false, error: traducirError(error.message) };
    if (data === null || data === undefined) return { ok: false, error: MENSAJES_ERROR.PIN_INCORRECTO ?? "El PIN no es correcto." };
    return { ok: true, data: { montoAcreditado: Number(data) } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Completar venta ───────────────────────────────────────────────────────

export interface ResultadoVenta {
  saldoCobrado: number;
  descuentoPuntos: number;
  propina: number;
  puntosCanjeados: number;
  puntosOtorgados: number;
  /** Presente si algún handler del pipeline falló (la venta sí se completó). */
  aviso?: string;
}

export async function completarVenta(datos: {
  reservaId: string;
  productos: { productoId: string; cantidad: number }[];
  metodoPagoSaldo: "EFECTIVO" | "DATAFONO_PROPIO";
  propina?: number;
  metodoPagoPropina?: "EFECTIVO" | "DATAFONO_PROPIO";
  puntosACanjear?: number;
}): Promise<Resultado<ResultadoVenta>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("completar_venta_pos", {
      p_reserva_id: datos.reservaId,
      p_productos: datos.productos.map((p) => ({ producto_id: p.productoId, cantidad: p.cantidad })),
      p_metodo_pago_saldo: datos.metodoPagoSaldo,
      p_propina: datos.propina ?? 0,
      p_metodo_pago_propina: datos.metodoPagoPropina ?? "EFECTIVO",
      p_puntos_a_canjear: datos.puntosACanjear ?? 0,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    const r = data as {
      saldo_cobrado: number;
      descuento_puntos: number;
      propina: number;
      puntos_canjeados: number;
      puntos_otorgados: number;
    };

    const aviso = avisoPorFallosDePipeline(data, "completar_venta_pos");

    // El ascenso VIP automático (Lealtad, ADR-011) ya no se llama desde
    // aquí: es un handler del Pipeline de Eventos venta_completada
    // (migración 070-072), ejecutado dentro de la misma transacción de
    // completar_venta_pos() con aislamiento de fallos real.
    revalidatePath("/panel/pos");
    revalidatePath("/panel/agenda");
    return {
      ok: true,
      data: {
        saldoCobrado: r.saldo_cobrado,
        descuentoPuntos: r.descuento_puntos,
        propina: r.propina,
        puntosCanjeados: r.puntos_canjeados,
        puntosOtorgados: r.puntos_otorgados,
        aviso,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

// ── Cierre de caja ───────────────────────────────────────────────────────

export interface CierreCaja {
  fecha: string;
  efectivo: number;
  digital: number;
  total: number;
  /** Caja menor (migración 113): ausentes (0/[]) mientras la migración no esté aplicada. */
  egresos: number;
  efectivoEsperado: number;
  egresosLista: EgresoCaja[];
}

export interface EgresoCaja {
  id: string;
  monto: number;
  concepto: string;
  categoria: string;
  anulado: boolean;
  anuladoMotivo: string | null;
  hora: string;
}

export async function obtenerCierreCaja(negocioId: string, sedeId?: string | null, fecha?: string): Promise<Resultado<CierreCaja>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("cierre_caja_dia", {
      p_negocio_id: negocioId,
      p_sede_id: sedeId ?? undefined,
      p_fecha: fecha ?? undefined,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    const r = data as {
      fecha: string; efectivo: number; digital: number; total: number;
      egresos?: number; efectivo_esperado?: number;
      egresos_lista?: { id: string; monto: number; concepto: string; categoria: string; anulado: boolean; anulado_motivo: string | null; hora: string }[];
    };
    return {
      ok: true,
      data: {
        fecha: r.fecha, efectivo: r.efectivo, digital: r.digital, total: r.total,
        egresos: Number(r.egresos ?? 0),
        efectivoEsperado: Number(r.efectivo_esperado ?? r.efectivo),
        egresosLista: (r.egresos_lista ?? []).map((e) => ({
          id: e.id, monto: Number(e.monto), concepto: e.concepto, categoria: e.categoria,
          anulado: e.anulado, anuladoMotivo: e.anulado_motivo, hora: e.hora,
        })),
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

type RpcSinTipos = { rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }> };

const ERRORES_EGRESO: Record<string, string> = {
  MONTO_INVALIDO: "El monto debe ser mayor a 0 y menor a 5.000.000.",
  CONCEPTO_INVALIDO: "Escribe en qué se gastó (mínimo 2 letras).",
  SEDE_INVALIDA: "La sede no pertenece a este negocio.",
  NO_AUTORIZADO: "Solo el dueño o el guardián de la sede pueden registrar egresos.",
  EGRESO_YA_ANULADO: "Ese egreso ya fue anulado.",
  MOTIVO_REQUERIDO: "Escribe el motivo de la anulación (mínimo 3 letras).",
};

function errorEgreso(mensaje: string) {
  const clave = Object.keys(ERRORES_EGRESO).find((k) => mensaje.includes(k));
  return clave ? ERRORES_EGRESO[clave] : "No se pudo completar la operación.";
}

/** Caja menor: registra un egreso del día. El monto y la fecha los valida y fija la BD, no esta función. */
export async function registrarEgresoCaja(datos: { negocioId: string; sedeId: string; monto: number; concepto: string; categoria: string }): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await (supabase as unknown as RpcSinTipos).rpc("registrar_egreso_caja", {
      p_negocio_id: datos.negocioId, p_sede_id: datos.sedeId, p_monto: datos.monto, p_concepto: datos.concepto, p_categoria: datos.categoria,
    });
    if (error) return { ok: false, error: errorEgreso(error.message) };
    revalidatePath("/panel/pos/caja");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

/** Los egresos no se borran: se anulan con motivo y queda auditado. */
export async function anularEgresoCaja(egresoId: string, motivo: string): Promise<Resultado> {
  try {
    const { supabase } = await usuarioActual();
    const { error } = await (supabase as unknown as RpcSinTipos).rpc("anular_egreso_caja", { p_egreso_id: egresoId, p_motivo: motivo });
    if (error) return { ok: false, error: errorEgreso(error.message) };
    revalidatePath("/panel/pos/caja");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}


// ── Capacidades por plan, pagos mixtos y devoluciones (migración 240) ───────

export interface CapacidadesPOS {
  posCompleto: boolean;
  pagosMixtos: boolean;
  devoluciones: boolean;
  puntos: boolean;
  giftCards: boolean;
  propina: boolean;
}

/** Solo para decidir qué mostrar. La autoridad es el servidor: cada RPC vuelve a exigir el plan. */
export async function obtenerCapacidadesPOS(negocioId: string): Promise<Resultado<CapacidadesPOS>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await (supabase as unknown as RpcSinTipos).rpc("capacidades_pos", { p_negocio_id: negocioId });
    if (error) return { ok: false, error: traducirError(error.message) };
    const r = data as { pos_completo: boolean; pagos_mixtos: boolean; devoluciones: boolean; puntos: boolean; gift_cards: boolean; propina: boolean };
    return { ok: true, data: { posCompleto: r.pos_completo, pagosMixtos: r.pagos_mixtos, devoluciones: r.devoluciones, puntos: r.puntos, giftCards: r.gift_cards, propina: r.propina } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

export async function completarVentaMixta(datos: {
  reservaId: string;
  productos: { productoId: string; cantidad: number }[];
  pagos: { medio: "EFECTIVO" | "DATAFONO_PROPIO"; monto: number }[];
  propina?: number;
  puntosACanjear?: number;
}): Promise<Resultado<ResultadoVenta>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await (supabase as unknown as RpcSinTipos).rpc("completar_venta_pos_mixto", {
      p_reserva_id: datos.reservaId,
      p_productos: datos.productos.map((p) => ({ producto_id: p.productoId, cantidad: p.cantidad })),
      p_pagos: datos.pagos,
      p_propina: datos.propina ?? 0,
      p_metodo_pago_propina: "EFECTIVO",
      p_puntos_a_canjear: datos.puntosACanjear ?? 0,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    const r = data as { saldo_cobrado: number; descuento_puntos: number; propina: number; puntos_canjeados: number; puntos_otorgados: number };
    revalidatePath("/panel/pos");
    revalidatePath("/panel/agenda");
    return {
      ok: true,
      data: {
        saldoCobrado: r.saldo_cobrado, descuentoPuntos: r.descuento_puntos, propina: r.propina,
        puntosCanjeados: r.puntos_canjeados, puntosOtorgados: r.puntos_otorgados,
        aviso: avisoPorFallosDePipeline(data, "completar_venta_pos") ?? undefined,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}

/** Devolución total o parcial de una venta ya cobrada. No borra pagos: queda como registro aparte (ver migración 240). */
export async function registrarDevolucionPOS(datos: {
  reservaId: string;
  tipo: "TOTAL" | "PARCIAL";
  monto: number;
  medio: "EFECTIVO" | "DATAFONO_PROPIO";
  motivo: string;
  items?: { productoId: string; cantidad: number }[];
  claveIdempotencia: string;
}): Promise<Resultado<{ id: string; repetida: boolean }>> {
  try {
    const { supabase } = await usuarioActual();
    const { data, error } = await (supabase as unknown as RpcSinTipos).rpc("registrar_devolucion_pos", {
      p_reserva_id: datos.reservaId,
      p_tipo: datos.tipo,
      p_monto: datos.monto,
      p_medio: datos.medio,
      p_motivo: datos.motivo,
      p_items: (datos.items ?? []).map((i) => ({ producto_id: i.productoId, cantidad: i.cantidad })),
      p_clave_idempotencia: datos.claveIdempotencia,
    });
    if (error) return { ok: false, error: traducirError(error.message) };
    const r = data as { id: string; repetida: boolean };
    revalidatePath("/panel/pos");
    revalidatePath("/panel/pos/caja");
    return { ok: true, data: { id: r.id, repetida: r.repetida } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error inesperado." };
  }
}
