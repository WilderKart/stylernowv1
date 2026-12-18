import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { ErrorBold, crearEnlaceBold, obtenerEnlaceBold, type EnlaceBold } from "./cliente";

/**
 * Cobro de planes con Bold (API Link de Pagos).
 *
 * Regla de oro: el estado de un cobro NUNCA sale del navegador ni del cuerpo de un webhook. Todo cambio de
 * estado pasa por `confirmarCobroBold`, que vuelve a consultar el enlace a Bold con la llave de identidad y
 * valida enlace, monto, moneda y ambiente contra lo que StylerNow guardó al crearlo. Solo entonces llama a
 * `bold_aplicar_evento` (idempotente, en la base).
 */

type Rpc = (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }>;
type Tabla = {
  select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }> } };
};
export type AdminBold = { rpc: Rpc; from: (t: string) => Tabla };

export function adminBold(): AdminBold {
  return createAdminClient() as unknown as AdminBold;
}

export interface RegistroBold {
  pago_id: string;
  negocio_id: string;
  payment_link: string;
  checkout_url: string;
  referencia: string;
  monto: number | string;
  is_sandbox: boolean;
  estado_enlace: string;
  transaction_id: string | null;
  merchant_id?: string | null;
  ultima_consulta_at?: string | null;
}

/** Mínimo entre consultas a Bold por cobro cuando las pide un navegador (el webhook y el cron no se limitan). */
export const MIN_MS_ENTRE_CONSULTAS = 3_000;

export function consultadoRecientemente(r: Pick<RegistroBold, "ultima_consulta_at">, ahora = Date.now(), ventanaMs = MIN_MS_ENTRE_CONSULTAS): boolean {
  const t = r.ultima_consulta_at ? Date.parse(r.ultima_consulta_at) : NaN;
  return Number.isFinite(t) && ahora - t >= 0 && ahora - t < ventanaMs;
}

export type ResultadoBold =
  | { estado: "APROBADO"; reservaId: null }
  | { estado: "RECHAZADO"; reservaId: null }
  | { estado: "PENDIENTE" }
  | { estado: "SIN_CAMBIOS"; motivo: string }
  | { estado: "REQUIERE_REVISION"; motivo: string };

export interface TrazaBold {
  pagoId: string | null;
  negocioId: string | null;
  estadoProveedor: string | null;
  esSandbox: boolean | null;
}

const MOTIVOS_REVISION: ReadonlySet<string> = new Set([
  "DOBLE_COBRO_EN_REVISION",
  "PAGO_TARDIO_EN_REVISION",
  "SIMULADO_EN_NEGOCIO_CON_COBROS_REALES",
  "TRANSACCION_NO_COINCIDE",
]);

const trazaVacia = (): TrazaBold => ({ pagoId: null, negocioId: null, estadoProveedor: null, esSandbox: null });

export async function registroPorPago(admin: AdminBold, pagoId: string): Promise<RegistroBold | null> {
  const { data } = await admin.from("pago_bold").select("*").eq("pago_id", pagoId).maybeSingle();
  return (data as RegistroBold | null) ?? null;
}

/** El webhook de un enlace API trae como `reference` el id del enlace (LNK_…); se acepta también nuestra referencia. */
export async function registroPorReferencia(admin: AdminBold, referencia: string): Promise<RegistroBold | null> {
  const porEnlace = await admin.from("pago_bold").select("*").eq("payment_link", referencia).maybeSingle();
  if (porEnlace.data) return porEnlace.data as RegistroBold;
  const porRef = await admin.from("pago_bold").select("*").eq("referencia", referencia).maybeSingle();
  return (porRef.data as RegistroBold | null) ?? null;
}

async function abrirRevision(admin: AdminBold, pagoId: string, tipo: string, tx: string, detalle: Record<string, unknown>) {
  await admin.rpc("pago_revision_abrir", { p_pago_id: pagoId, p_tipo: tipo, p_id_transaccion: tx, p_detalle: detalle });
}

/**
 * Confirma un cobro contra Bold y aplica el resultado. `idTransaccionWebhook` solo se usa si Bold no informa
 * un id de transacción en la consulta del enlace.
 */
export async function confirmarCobroBold(
  pagoId: string,
  opciones: { idTransaccionWebhook?: string | null; idComercioWebhook?: string | null; admin?: AdminBold; consultar?: (id: string) => Promise<EnlaceBold> } = {}
): Promise<{ resultado: ResultadoBold; traza: TrazaBold }> {
  const admin = opciones.admin ?? adminBold();
  const consultar = opciones.consultar ?? obtenerEnlaceBold;
  const b = await registroPorPago(admin, pagoId);
  if (!b) return { resultado: { estado: "SIN_CAMBIOS", motivo: "SIN_ENLACE_BOLD" }, traza: trazaVacia() };
  const traza: TrazaBold = { pagoId, negocioId: b.negocio_id, estadoProveedor: null, esSandbox: b.is_sandbox };

  // Asociación: el cobro, el negocio y el monto guardados en `pago` deben ser los del enlace. Nada de esto viene del webhook.
  const { data: pagoData } = await admin.from("pago").select("id, negocio_id, monto, pasarela, metadata").eq("id", pagoId).maybeSingle();
  const pagoFila = pagoData as { negocio_id: string; monto: number | string; pasarela: string | null; metadata: { concepto?: string } | null } | null;
  if (!pagoFila) return { resultado: { estado: "SIN_CAMBIOS", motivo: "PAGO_NO_ENCONTRADO" }, traza };
  if (pagoFila.pasarela !== "BOLD" || pagoFila.negocio_id !== b.negocio_id || Number(pagoFila.monto) !== Number(b.monto) || !["PLAN", "FE_ADICIONAL"].includes(pagoFila.metadata?.concepto ?? "")) {
    await abrirRevision(admin, pagoId, "CUENTA_NO_COINCIDE", b.transaction_id ?? "", { motivo: "ASOCIACION_NO_COINCIDE" });
    return { resultado: { estado: "REQUIERE_REVISION", motivo: "ASOCIACION_NO_COINCIDE" }, traza };
  }

  const e = await consultar(b.payment_link);
  traza.estadoProveedor = e.estado;

  // Ambiente: sin verificar o distinto del guardado al crear el enlace → no se activa nada.
  if (e.esSandbox === null) {
    await abrirRevision(admin, pagoId, "ENTORNO_NO_COINCIDE", b.transaction_id ?? "", { motivo: "AMBIENTE_NO_VERIFICADO", estado_bold: e.estado });
    return { resultado: { estado: "REQUIERE_REVISION", motivo: "AMBIENTE_NO_VERIFICADO" }, traza };
  }
  if (e.esSandbox !== b.is_sandbox) {
    await abrirRevision(admin, pagoId, "ENTORNO_NO_COINCIDE", b.transaction_id ?? "", { motivo: "AMBIENTE_CAMBIO", guardado: b.is_sandbox, bold: e.esSandbox });
    return { resultado: { estado: "REQUIERE_REVISION", motivo: "AMBIENTE_CAMBIO" }, traza };
  }
  if (e.id !== b.payment_link) return { resultado: { estado: "SIN_CAMBIOS", motivo: "ENLACE_NO_COINCIDE" }, traza };

  const idTx = e.idTransaccion ?? opciones.idTransaccionWebhook ?? null;
  await admin.rpc("bold_actualizar_enlace", {
    p_pago_id: pagoId,
    p_estado_enlace: e.estado,
    p_medio_pago: e.medioPago,
    p_transaction_id: idTx,
    p_merchant_id: e.idComercio,
  });

  if (e.estado === "ACTIVE" || e.estado === "PROCESSING") return { resultado: { estado: "PENDIENTE" }, traza };

  const monto = Number(b.monto);
  const payload = {
    transaction_amount: monto,
    live_mode: !b.is_sandbox,
    payment_type_id: e.medioPago ?? "BOLD",
    status: e.estado,
  };

  if (e.estado === "PAID") {
    if (e.total === null || e.total !== monto) {
      await abrirRevision(admin, pagoId, "MONTO_NO_COINCIDE", idTx ?? b.payment_link, { esperado: monto, informado: e.total });
      return { resultado: { estado: "REQUIERE_REVISION", motivo: "MONTO_NO_COINCIDE" }, traza };
    }
    if (e.moneda !== null && e.moneda.toUpperCase() !== "COP") {
      await abrirRevision(admin, pagoId, "MONTO_NO_COINCIDE", idTx ?? b.payment_link, { motivo: "MONEDA_NO_COINCIDE", moneda: e.moneda });
      return { resultado: { estado: "REQUIERE_REVISION", motivo: "MONEDA_NO_COINCIDE" }, traza };
    }
    // Comercio: lo que informan Bold (consulta), el webhook y lo guardado deben coincidir entre sí y con el comercio que ya
    // cobró antes en este mismo ambiente. La primera transacción aprobada de un ambiente fija el comercio esperado.
    const vistos = new Set([b.merchant_id, e.idComercio, opciones.idComercioWebhook].filter((x): x is string => Boolean(x)));
    const conocido = ((await admin.rpc("bold_comercio_conocido", { p_is_sandbox: b.is_sandbox })).data as string | null) ?? null;
    const actual = [...vistos][0] ?? null;
    if (vistos.size > 1 || (conocido && (!actual || actual !== conocido))) {
      await abrirRevision(admin, pagoId, "CUENTA_NO_COINCIDE", idTx ?? b.payment_link, { motivo: vistos.size > 1 ? "COMERCIO_INCONSISTENTE" : "COMERCIO_NO_COINCIDE" });
      return { resultado: { estado: "REQUIERE_REVISION", motivo: "COMERCIO_NO_COINCIDE" }, traza };
    }
    const r = await admin.rpc("bold_aplicar_evento", {
      p_pago_id: pagoId,
      p_id_transaccion: idTx ?? `link:${b.payment_link}`,
      p_estado: "APROBADO",
      p_payload: payload,
    });
    if (r.error) throw new Error(`bold_aplicar_evento: ${r.error.message}`);
    const res = (r.data ?? {}) as { procesado?: boolean; motivo?: string };
    if (res.procesado) return { resultado: { estado: "APROBADO", reservaId: null }, traza };
    if (res.motivo && MOTIVOS_REVISION.has(res.motivo)) return { resultado: { estado: "REQUIERE_REVISION", motivo: res.motivo }, traza };
    return { resultado: { estado: "SIN_CAMBIOS", motivo: res.motivo ?? "SIN_EFECTO" }, traza };
  }

  // REJECTED / CANCELLED / EXPIRED: el cobro se cierra (un intento posterior aprobado aún puede aplicarse).
  const r = await admin.rpc("bold_aplicar_evento", {
    p_pago_id: pagoId,
    p_id_transaccion: idTx ?? `link:${b.payment_link}:${e.estado}`,
    p_estado: "RECHAZADO",
    p_payload: payload,
  });
  if (r.error) throw new Error(`bold_aplicar_evento: ${r.error.message}`);
  return { resultado: { estado: "RECHAZADO", reservaId: null }, traza };
}

export interface DatosPreparacion {
  descripcion: string;
  urlRetorno: string | null;
  emailPagador?: string | null;
}

export interface EnlacePreparado {
  pagoId: string;
  url: string;
  enlaceId: string;
  /** El enlace existe y Bold lo marca «en proceso» (p. ej. PSE esperando al banco): no se debe volver a pagar. */
  enProceso?: boolean;
}

/**
 * Deja listo el enlace de pago de un cobro BOLD pendiente (lo creó `bold_solicitar_pago_plan` con la sesión de
 * la persona). Si el cobro ya tiene enlace vigente lo reutiliza; si ya no sirve lo cierra y avisa.
 */
export async function prepararEnlaceBold(
  pagoId: string,
  datos: DatosPreparacion,
  admin: AdminBold = adminBold()
): Promise<EnlacePreparado> {
  const { data: pagoData } = await admin.from("pago").select("id, monto, estado, pasarela, tipo").eq("id", pagoId).maybeSingle();
  const pago = pagoData as { id: string; monto: number | string; estado: string; pasarela: string | null; tipo: string } | null;
  if (!pago || pago.pasarela !== "BOLD" || pago.tipo !== "SUSCRIPCION") throw new ErrorBold("PAGO_NO_ES_DE_BOLD");
  if (pago.estado !== "PENDIENTE") throw new ErrorBold("PAGO_YA_PROCESADO");

  const existente = await registroPorPago(admin, pagoId);
  if (existente) {
    const { resultado } = await confirmarCobroBold(pagoId, { admin });
    if (resultado.estado === "PENDIENTE") {
      const actual = await registroPorPago(admin, pagoId);
      return { pagoId, url: existente.checkout_url, enlaceId: existente.payment_link, enProceso: actual?.estado_enlace === "PROCESSING" };
    }
    throw new ErrorBold(resultado.estado === "APROBADO" ? "PAGO_YA_PROCESADO" : "ENLACE_CERRADO");
  }

  // Antes de cobrar se pueden exigir los datos fiscales (ajuste de la consola; apagado por defecto), igual que en Mercado Pago.
  const permitido = await admin.rpc("fiscal_pago_puede_cobrarse", { p_pago_id: pagoId });
  if (permitido.data === false) throw new ErrorBold("DATOS_FISCALES_PENDIENTES");

  const monto = Number(pago.monto);
  const creado = await crearEnlaceBold({ monto, descripcion: datos.descripcion, urlRetorno: datos.urlRetorno, emailPagador: datos.emailPagador });
  // El ambiente lo dice Bold, no una variable nuestra. Si no se puede verificar, el cobro no se activa.
  const verificado = await obtenerEnlaceBold(creado.id);
  if (verificado.esSandbox === null) throw new ErrorBold("AMBIENTE_NO_VERIFICADO");
  if (verificado.total !== null && verificado.total !== monto) throw new ErrorBold("BOLD_MONTO_NO_COINCIDE");

  const referencia = `SN${pagoId.replace(/-/g, "").slice(0, 24)}`;
  const reg = await admin.rpc("bold_registrar_enlace", {
    p_pago_id: pagoId,
    p_payment_link: creado.id,
    p_checkout_url: creado.url,
    p_referencia: referencia,
    p_is_sandbox: verificado.esSandbox,
    p_estado_enlace: verificado.estado,
    p_expira_at: null,
  });
  if (reg.error) {
    // Dos clics simultáneos: el segundo enlace queda sin uso y se usa el que ganó.
    if (reg.error.message.includes("PAGO_YA_TIENE_ENLACE")) {
      const ganador = await registroPorPago(admin, pagoId);
      if (ganador) return { pagoId, url: ganador.checkout_url, enlaceId: ganador.payment_link };
    }
    throw new ErrorBold(`REGISTRO_ENLACE:${reg.error.message.slice(0, 60)}`);
  }
  return { pagoId, url: creado.url, enlaceId: creado.id };
}

/** Cobros de Bold que el webhook pudo no resolver (en pruebas Bold no envía webhooks solo): los reconsulta. */
export async function reconciliarCobrosBold(limite = 30, presupuestoMs = 20_000): Promise<{ revisados: number; cambiados: number; fallidos: number }> {
  const admin = adminBold();
  const resumen = { revisados: 0, cambiados: 0, fallidos: 0 };
  const cerrados = await admin.rpc("bold_cerrar_sin_enlace", { p_minutos: 30 });
  if (cerrados.error) console.error("[bold] no se pudieron cerrar cobros sin enlace", cerrados.error.message);
  const { data, error } = await admin.rpc("bold_pendientes_conciliar", { p_limite: limite });
  if (error) throw new Error(`bold_pendientes_conciliar: ${error.message}`);
  const fin = Date.now() + presupuestoMs;
  for (const fila of (data as { pago_id: string }[] | null) ?? []) {
    if (Date.now() >= fin) break;
    resumen.revisados += 1;
    try {
      const { resultado } = await confirmarCobroBold(fila.pago_id, { admin });
      if (resultado.estado === "APROBADO" || resultado.estado === "RECHAZADO" || resultado.estado === "REQUIERE_REVISION") resumen.cambiados += 1;
    } catch (e) {
      resumen.fallidos += 1;
      console.error("[bold] no se pudo reconsultar el cobro", fila.pago_id, e instanceof ErrorBold ? e.codigo : "ERROR");
    }
  }
  return resumen;
}

/**
 * Al abrir «Plan y facturación» (p. ej. al volver de Bold por PSE, donde el modal original ya no existe) se confirma con Bold
 * cualquier cobro de plan que siga pendiente. Solo cobros PENDIENTES del negocio indicado por el SERVIDOR (nunca por el navegador),
 * máximo 3 y con el mismo freno de consultas. Nunca lanza: si Bold no responde, la pantalla se muestra igual y el cron conciliará.
 */
export async function reconciliarPendientesDeNegocio(negocioId: string): Promise<number> {
  try {
    const admin = createAdminClient();
    const desde = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
    const { data } = await admin
      .from("pago")
      .select("id")
      .eq("negocio_id", negocioId)
      .eq("pasarela", "BOLD")
      .eq("estado", "PENDIENTE")
      .gte("created_at", desde)
      .order("created_at", { ascending: false })
      .limit(3);
    let aprobados = 0;
    for (const p of data ?? []) {
      const reg = await registroPorPago(adminBold(), p.id);
      if (!reg || consultadoRecientemente(reg)) continue;
      const { resultado } = await confirmarCobroBold(p.id);
      if (resultado.estado === "APROBADO") aprobados++;
    }
    return aprobados;
  } catch (e) {
    console.error("[bold] no se pudo conciliar al abrir el plan", e instanceof ErrorBold ? e.codigo : "ERROR");
    return 0;
  }
}
