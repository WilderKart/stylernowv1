import "server-only";

import { enviarAlertaOperativa } from "@/lib/observabilidad/alertas";
import { createAdminClient } from "@/lib/supabase/admin";
import { buscarPagoPorReferencia, obtenerPago, type PagoPasarela } from "./mercadopago";
import { conexionesDeCuenta, cuentaDePago, cuentaVendedorDeConexion, tokenDeConexion } from "./conexiones";
import { entornoPagos, liveModeCoincide } from "./entorno";
import { procesarReembolsosSinFallar } from "./reembolsos";

/**
 * Reconciliación de un cobro contra la pasarela.
 *
 * Es el único camino por el que un `pago` cambia de estado, y lo comparten el webhook
 * (05-API/06_Webhooks.md) y el retorno del Cliente desde el checkout. En ambos casos el
 * estado se lee de la API de Mercado Pago, nunca del cuerpo del webhook ni de la URL de
 * retorno — así un tercero no puede confirmar una Reserva falsificando una notificación.
 *
 * La idempotencia vive en `aplicar_evento_pago`: reenviar el mismo evento N veces
 * produce exactamente un efecto de negocio.
 */

export type ResultadoSincronizacion =
  | { estado: "APROBADO"; reservaId: string | null }
  | { estado: "RECHAZADO"; reservaId: string | null }
  | { estado: "PENDIENTE" }
  | { estado: "SIN_CAMBIOS"; motivo: string }
  | { estado: "REEMBOLSADO"; motivo: string }
  | { estado: "EN_DISPUTA"; reservaId: string | null }
  | { estado: "REQUIERE_REVISION"; motivo: string };

/** Datos de trazabilidad para el registro del webhook (sin datos del pagador ni secretos). */
export interface TrazaSincronizacion {
  pagoId: string | null;
  negocioId: string | null;
  estadoProveedor: string | null;
  liveMode: boolean | null;
}

/** Estados del proveedor posteriores a la aprobación: no los aplica `aplicar_evento_pago`. */
const ESTADOS_DISPUTA = new Set(["charged_back", "in_mediation"]);
const ESTADOS_REEMBOLSO = new Set(["refunded"]);

/**
 * Devuelve un código de problema si el pago informado no corresponde a este entorno o a la cuenta
 * del negocio dueño del cobro; null si todo coincide.
 */
async function verificarOrigen(pagoId: string, p: PagoPasarela): Promise<string | null> {
  if (!liveModeCoincide(p.liveMode)) return "PAGO_ENTORNO_NO_COINCIDE";
  const cuenta = await cuentaDePago(pagoId);
  if (cuenta.conexionId) {
    const vendedor = await cuentaVendedorDeConexion(cuenta.conexionId);
    if (!vendedor || !p.collectorId || vendedor !== p.collectorId) return "PAGO_VENDEDOR_NO_COINCIDE";
  }
  return null;
}

/**
 * Contracargo, mediación o reembolso hecho fuera de StylerNow (desde el panel de Mercado Pago del
 * negocio). El origen ya fue verificado. No se mueve dinero ni se reescribe el pago:
 *  - disputa → EN_DISPUTA (el libro lo anota como REQUIERE_REVISION, migración 122);
 *  - reembolso propio (fila en `reembolso`) → lo concilia su worker (116), aquí no se toca;
 *  - reembolso externo → auditoría para revisión manual (no hay registro propio que conciliar).
 */
async function aplicarPosterior(pagoId: string, p: PagoPasarela): Promise<ResultadoSincronizacion> {
  const admin = createAdminClient();

  if (ESTADOS_DISPUTA.has(p.estadoCrudo)) {
    // Función de la migración 130 (aún no está en los tipos generados).
    const rpc = (admin as unknown as { rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc.bind(admin);
    const { data, error } = await rpc("pago_registrar_disputa", {
      p_pago_id: pagoId,
      p_id_transaccion: p.id,
      p_estado_proveedor: p.estadoCrudo,
    });
    if (error) throw new Error(`pago_registrar_disputa: ${error.message}`);
    const r = (data ?? {}) as { procesado?: boolean; motivo?: string; reserva_id?: string | null };
    if (r.procesado) return { estado: "EN_DISPUTA", reservaId: r.reserva_id ?? null };
    return { estado: "SIN_CAMBIOS", motivo: r.motivo ?? "SIN_EFECTO" };
  }

  // Reembolso: ¿lo pidió StylerNow? Entonces lo concilia el worker de reembolsos.
  const { data: propios } = await admin.from("reembolso").select("id").eq("pago_id", pagoId).limit(1);
  if ((propios ?? []).length > 0) return { estado: "SIN_CAMBIOS", motivo: "REEMBOLSO_PROPIO_EN_CONCILIACION" };

  const { data: ya } = await admin
    .from("evento_auditoria")
    .select("id")
    .eq("entidad_id", pagoId)
    .eq("accion", "PAGO_REEMBOLSO_EXTERNO")
    .limit(1);
  if ((ya ?? []).length === 0) {
    const { data: fila } = await admin.from("pago").select("negocio_id, estado").eq("id", pagoId).maybeSingle();
    await admin.from("evento_auditoria").insert({
      entidad_tipo: "pago",
      entidad_id: pagoId,
      accion: "PAGO_REEMBOLSO_EXTERNO",
      actor_tipo: "SISTEMA",
      negocio_id: (fila as { negocio_id?: string } | null)?.negocio_id ?? null,
      payload_despues: { id_transaccion: p.id, estado_proveedor: p.estadoCrudo, estado_local: (fila as { estado?: string } | null)?.estado ?? null },
    });
  }
  return { estado: "REQUIERE_REVISION", motivo: "REEMBOLSO_EXTERNO" };
}

type RpcLibre = { rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string; code?: string } | null }> };

/** La base aún sin la migración 219/221: no se rompe el webhook por ello (orden de despliegue: base primero). */
const funcionAusente = (e: { code?: string; message: string }) => e.code === "PGRST202" || /could not find the function/i.test(e.message);

async function abrirRevision(pagoId: string, tipo: string, idTransaccion: string, detalle: Record<string, unknown>) {
  const admin = createAdminClient() as unknown as Partial<RpcLibre>;
  if (typeof admin.rpc !== "function") return;
  const r = await admin.rpc.call(admin, "pago_revision_abrir", { p_pago_id: pagoId, p_tipo: tipo, p_id_transaccion: idTransaccion, p_detalle: detalle });
  if (r?.error && !funcionAusente(r.error)) console.error("[conciliacion] no se pudo abrir la revisión", pagoId, tipo, r.error.message);
  await avisarRevisiones();
}

/** Dinero retenido para revisión: el equipo se entera aunque la facturación esté apagada. Cada caso se avisa una sola vez. */
async function avisarRevisiones() {
  try {
    const admin = createAdminClient() as unknown as Partial<RpcLibre>;
    if (typeof admin.rpc !== "function") return;
    const r = await admin.rpc.call(admin, "pago_revision_tomar_avisos", { p_limite: 50 });
    const casos = Array.isArray(r?.data) ? (r.data as { tipo_caso: string }[]) : [];
    if (casos.length === 0) return;
    await enviarAlertaOperativa({
      tipo: "SALUD",
      titulo: "Cobros de StylerNow en revisión",
      severidad: "warning",
      detalle: { casos: casos.length, tipos: [...new Set(casos.map((c) => c.tipo_caso))].join(",") },
    });
  } catch (e) {
    console.error("[conciliacion] no se pudo avisar de los casos en revisión", e instanceof Error ? e.message : e);
  }
}

/**
 * Red de seguridad de reintegros cuyo aviso se perdió: vuelve a leer en la pasarela, por turnos, los cobros ya facturados.
 * Pasa por el mismo camino que el webhook; nunca mueve dinero.
 */
export async function reconciliarReintegros(limite = 10, presupuestoMs = 10_000) {
  const resumen = { revisados: 0, fallidos: 0 };
  const admin = createAdminClient() as unknown as RpcLibre;
  const { data, error } = await admin.rpc("fiscal_reintegros_por_revisar", { p_entorno: entornoPagos(), p_limite: limite });
  if (error) {
    if (funcionAusente(error)) return resumen;
    throw new Error(`fiscal_reintegros_por_revisar: ${error.message}`);
  }
  const fin = Date.now() + presupuestoMs;
  for (const f of (data ?? []) as { cobro_id: string; transaccion: string }[]) {
    if (Date.now() >= fin) break;
    resumen.revisados += 1;
    try {
      const cuenta = await cuentaDePago(f.cobro_id);
      const pasarela = await obtenerPago(f.transaccion, cuenta.token);
      if (pasarela.referenciaExterna !== f.cobro_id) throw new Error("REFERENCIA_NO_COINCIDE");
      await aplicar(f.cobro_id, pasarela);
    } catch (e) {
      resumen.fallidos += 1;
      console.error("[conciliacion] no se pudieron revisar los reintegros", f.cobro_id, e instanceof Error ? e.message : e);
    }
  }
  await avisarRevisiones();
  return resumen;
}

async function registrarReintegros(pagoId: string, p: PagoPasarela) {
  const admin = createAdminClient() as unknown as RpcLibre;
  for (const r of p.reembolsos ?? []) {
    const estado = r.estado === "approved" ? "CONFIRMADO" : r.estado === "rejected" || r.estado === "cancelled" ? "RECHAZADO" : r.estado === "in_process" ? "SOLICITADO" : "INCIERTO";
    const { error } = await admin.rpc("fiscal_registrar_reembolso", {
      p_pago_id: pagoId,
      p_origen: "MERCADOPAGO",
      p_referencia: r.id,
      p_monto: r.monto,
      p_estado: estado,
      p_id_transaccion: p.id,
    });
    // Un fallo transitorio se propaga: Mercado Pago reintenta y la operación es idempotente.
    if (error && !funcionAusente(error)) throw new Error(`fiscal_registrar_reembolso: ${error.message}`);
  }
}

async function aplicar(pagoId: string, pagoPasarela: PagoPasarela): Promise<ResultadoSincronizacion> {
  const admin = createAdminClient();

  const posterior = ESTADOS_DISPUTA.has(pagoPasarela.estadoCrudo) || ESTADOS_REEMBOLSO.has(pagoPasarela.estadoCrudo);
  if (pagoPasarela.estado === "PENDIENTE" && !posterior) {
    // Barberos adicionales (migración 173): Mercado Pago informa «pendiente» → el lote pasa a PAGO_PENDIENTE.
    // La función solo actúa sobre pagos de concepto STAFF_EXTRA; para cualquier otro pago no hace nada. Nunca activa cupos.
    await marcarAdicionalPendiente(pagoId, pagoPasarela.id);
    return { estado: "PENDIENTE" };
  }

  // Directiva Sandbox, etapas 2 y 5: el pago debe venir del entorno correcto y, si es de un negocio,
  // haber sido recibido por la cuenta de ESE negocio. Si no, no se aplica nada y queda en auditoría.
  const problema = await verificarOrigen(pagoId, pagoPasarela);
  if (problema) {
    const tipoRevision = problema === "PAGO_ENTORNO_NO_COINCIDE" ? "ENTORNO_NO_COINCIDE" : "CUENTA_NO_COINCIDE";
    await abrirRevision(pagoId, tipoRevision, pagoPasarela.id, { motivo: problema });
    await admin.from("evento_auditoria").insert({
      entidad_tipo: "pago",
      entidad_id: pagoId,
      accion: problema,
      actor_tipo: "SISTEMA",
      payload_despues: { id_transaccion: pagoPasarela.id, live_mode: pagoPasarela.liveMode, collector_id: pagoPasarela.collectorId },
    });
    return { estado: "SIN_CAMBIOS", motivo: problema };
  }

  // Reintegros confirmados de cobros de StylerNow → nota crédito (la base ignora los cobros de las barberías).
  await registrarReintegros(pagoId, pagoPasarela);
  if (posterior) {
    await abrirRevision(pagoId, ESTADOS_DISPUTA.has(pagoPasarela.estadoCrudo) ? "CONTRACARGO" : "REEMBOLSO_EXTERNO", pagoPasarela.id, {
      estado: pagoPasarela.estadoCrudo,
    });
    return aplicarPosterior(pagoId, pagoPasarela);
  }

  // Defensa en profundidad: nunca se aprueba un cobro cuyo monto en la pasarela no coincide con el que
  // nosotros fijamos al crear la preferencia (el monto sale siempre de `pago.monto`, nunca del cliente).
  // Tolerancia de 1 unidad por el redondeo de `unit_price`. Se deja constancia para revisión manual.
  if (pagoPasarela.estado === "APROBADO") {
    const { data: esperado } = await admin.from("pago").select("monto, estado").eq("id", pagoId).maybeSingle();
    if (esperado && esperado.estado !== "APROBADO" && Math.abs(Math.round(Number(esperado.monto)) - pagoPasarela.monto) > 1) {
      await admin.from("evento_auditoria").insert({
        entidad_tipo: "pago",
        entidad_id: pagoId,
        accion: "PAGO_MONTO_NO_COINCIDE",
        actor_tipo: "SISTEMA",
        payload_despues: { esperado: Number(esperado.monto), recibido: pagoPasarela.monto, id_transaccion: pagoPasarela.id },
      });
      await abrirRevision(pagoId, "MONTO_NO_COINCIDE", pagoPasarela.id, { esperado: Number(esperado.monto), recibido: pagoPasarela.monto });
      return { estado: "SIN_CAMBIOS", motivo: "MONTO_NO_COINCIDE" };
    }
  }

  const { data, error } = await admin.rpc("aplicar_evento_pago", {
    p_pago_id: pagoId,
    p_id_transaccion: pagoPasarela.id,
    p_estado: pagoPasarela.estado,
    p_payload: {
      id: pagoPasarela.id,
      status: pagoPasarela.estadoCrudo,
      status_detail: pagoPasarela.detalle,
      payment_method_id: pagoPasarela.metodo,
      payment_type_id: pagoPasarela.tipoMetodo,
      transaction_amount: pagoPasarela.monto,
      // Evidencia financiera del proveedor (sin datos del pagador): la usa el libro (129).
      live_mode: pagoPasarela.liveMode,
      collector_id: pagoPasarela.collectorId,
      net_received_amount: pagoPasarela.netoRecibido,
      fee_details: pagoPasarela.comisiones,
    },
  });

  if (error) throw new Error(`aplicar_evento_pago: ${error.message}`);

  const r = (data ?? {}) as {
    procesado?: boolean;
    requiere_reembolso?: boolean;
    motivo?: string;
    reserva_id?: string | null;
  };

  // Barberos adicionales (175): un pago que no cuadra con su lote NO activa nada ni se reembolsa solo; la base lo deja en la cola
  // de revisión (`adicional_pago_revision`) y aquí se devuelve REQUIERE_REVISION para que el webhook quede registrado como tal.
  if (!r.procesado && r.motivo === "ADICIONAL_EN_REVISION") {
    return { estado: "REQUIERE_REVISION", motivo: `ADICIONAL_EN_REVISION:${(r as { detalle?: string }).detalle ?? ""}` };
  }
  if (!r.procesado && (r.motivo === "DOBLE_COBRO_EN_REVISION" || r.motivo === "PAGO_TARDIO_EN_REVISION")) {
    await avisarRevisiones();
    return { estado: "REQUIERE_REVISION", motivo: r.motivo };
  }
  // Si el reintegro se vio antes de que el cobro estuviera aprobado, aquí ya puede registrarse (idempotente).
  if (pagoPasarela.estado === "APROBADO") await registrarReintegros(pagoId, pagoPasarela);
  if (!r.procesado) return { estado: "SIN_CAMBIOS", motivo: r.motivo ?? "SIN_EFECTO" };

  // 03-Business-Rules/03_Payment_Rules.md: pago que confirma después de la expiración
  // de la Reserva se reembolsa al 100%, sin intervención de soporte.
  if (r.requiere_reembolso) {
    // Se encola (idempotente por pago) y lo ejecuta el worker: el `pago` y el reverso del
    // wallet solo cambian cuando la pasarela confirma la devolución (migración 116).
    const { data: pago } = await admin.from("pago").select("monto").eq("id", pagoId).single();
    const { error: e } = await admin.rpc("_reembolso_crear", {
      p_pago_id: pagoId,
      p_monto: Number(pago?.monto ?? pagoPasarela.monto),
      p_pct: 100,
      p_motivo: "CANCELACION_NEGOCIO",
      p_origen: "PAGO_TARDIO",
      p_actor_tipo: "SISTEMA",
    });
    if (e) throw new Error(`_reembolso_crear: ${e.message}`);
    await procesarReembolsosSinFallar();

    return { estado: "REEMBOLSADO", motivo: r.motivo ?? "RESERVA_EXPIRADA" };
  }

  return pagoPasarela.estado === "APROBADO"
    ? { estado: "APROBADO", reservaId: r.reserva_id ?? null }
    : { estado: "RECHAZADO", reservaId: r.reserva_id ?? null };
}

/** Camino del retorno del checkout y del polling de la pantalla de pago. */
export async function sincronizarPago(pagoId: string): Promise<ResultadoSincronizacion> {
  // Cobros de Bold (API Link): su estado se confirma contra Bold, no contra Mercado Pago. Mercado Pago no se toca.
  const { data: pasarelaDelPago } = await (createAdminClient() as unknown as {
    from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: { pasarela: string | null } | null }> } } };
  })
    .from("pago")
    .select("pasarela")
    .eq("id", pagoId)
    .maybeSingle();
  if (pasarelaDelPago?.pasarela === "BOLD") {
    const { confirmarCobroBold } = await import("./bold/servicio");
    return (await confirmarCobroBold(pagoId)).resultado;
  }
  // Se consulta con el token de la cuenta en la que se cobró (negocio o plataforma).
  const cuenta = await cuentaDePago(pagoId);
  const pasarela = await buscarPagoPorReferencia(pagoId, cuenta.token);
  if (!pasarela) return { estado: "PENDIENTE" };
  return aplicar(pagoId, pasarela);
}

export interface ResumenConciliacion {
  revisados: number;
  cambiados: number;
  sinCambio: number;
  fallidos: number;
}

/**
 * Red de seguridad del cron diario: si el webhook no llegó (o falló) y el cliente no volvió a la
 * pantalla de pago, un `pago` con preferencia creada quedaría PENDIENTE para siempre. Se reconsultan
 * los pendientes del entorno actual con más de 15 minutos y menos de 7 días, por referencia externa
 * y con el token de la cuenta que cobró (mismo camino que el retorno del checkout). Nunca crea
 * cobros ni reembolsa por su cuenta: solo aplica el estado que confirma Mercado Pago.
 */
export async function reconciliarPagosPendientes(limite = 30): Promise<ResumenConciliacion> {
  const resumen: ResumenConciliacion = { revisados: 0, cambiados: 0, sinCambio: 0, fallidos: 0 };
  const admin = createAdminClient() as unknown as {
    from: (t: string) => {
      select: (c: string) => {
        eq: (c: string, v: string) => {
          eq: (c: string, v: string) => {
            not: (c: string, op: string, v: null) => {
              lt: (c: string, v: string) => {
                gt: (c: string, v: string) => {
                  order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: { id: string }[] | null; error: { message: string } | null }> };
                };
              };
            };
          };
        };
      };
    };
  };
  const ahora = Date.now();
  const { data, error } = await admin
    .from("pago")
    .select("id")
    .eq("estado", "PENDIENTE")
    .eq("entorno", entornoPagos())
    .not("id_preferencia_pasarela", "is", null)
    .lt("created_at", new Date(ahora - 15 * 60_000).toISOString())
    .gt("created_at", new Date(ahora - 7 * 24 * 3_600_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(limite);
  if (error) throw new Error(`reconciliarPagosPendientes: ${error.message}`);

  // Cobros de StylerNow con un intento rechazado: puede haber un reintento aprobado cuyo aviso se perdió.
  let rechazados: { id: string }[] = [];
  try {
    const r = await (createAdminClient() as unknown as ConsultaRechazados)
      .from("pago")
      .select("id")
      .eq("estado", "RECHAZADO")
      .eq("entorno", entornoPagos())
      .in("tipo", ["SUSCRIPCION", "PAQUETE_CREDITOS_IA", "PAQUETE_CONVERSACIONES_WHATSAPP"])
      .not("id_preferencia_pasarela", "is", null)
      .gt("created_at", new Date(ahora - 7 * 24 * 3_600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(limite);
    rechazados = r.data ?? [];
  } catch (e) {
    console.error("[conciliacion] no se pudieron leer los rechazados", e instanceof Error ? e.message : e);
  }

  const pendientes = data ?? [];
  const finRechazados = Date.now() + 20_000;
  for (const [i, { id }] of [...pendientes, ...rechazados].entries()) {
    // Los rechazados son el repaso: no pueden dejar sin tiempo a las tareas siguientes del cron.
    if (i >= pendientes.length && Date.now() >= finRechazados) break;
    resumen.revisados += 1;
    try {
      const r = await sincronizarPago(id);
      if (r.estado === "PENDIENTE" || r.estado === "SIN_CAMBIOS") resumen.sinCambio += 1;
      else resumen.cambiados += 1;
    } catch (e) {
      // Conexión revocada, pasarela caída…: se reintenta en la siguiente corrida. Sin datos del pagador.
      resumen.fallidos += 1;
      console.error("[conciliacion] no se pudo reconsultar el pago", id, e instanceof Error ? e.message : e);
    }
  }
  return resumen;
}

type ConsultaRechazados = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (c: string, v: string) => {
        eq: (c: string, v: string) => {
          in: (c: string, v: string[]) => {
            not: (c: string, op: string, v: null) => {
              gt: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: { id: string }[] | null }> } };
            };
          };
        };
      };
    };
  };
};

/**
 * Camino del webhook: llega el id de la transacción, no el de nuestro `pago`.
 * `conexionId` es el que pusimos en la `notification_url` del cobro (cuenta del negocio);
 * sin él, la transacción es de la cuenta de StylerNow. Aunque alguien lo alterara, la
 * transacción solo se encuentra con el token de la cuenta que realmente la cobró, y
 * además se exige que el `pago` esté ligado a esa misma cuenta.
 */
export interface OrigenNotificacion {
  /** Conexión puesta por nosotros en la `notification_url` del cobro (`?c=`). */
  conexionId?: string | null;
  /** `user_id` del vendedor que trae la notificación cuando llega por la URL del panel. */
  cuentaVendedor?: string | null;
}

/**
 * Igual que `sincronizarDesdeTransaccion`, pero devuelve también la traza para el registro del
 * webhook. Si la notificación trae `?c=`, manda esa conexión. Si no, y trae el `user_id` del vendedor,
 * se usan las conexiones CONECTADAS de esa cuenta: el pago debe estar ligado a una de ellas y su
 * collector debe ser esa cuenta (se verifica en `aplicar`). Sin ninguno de los dos, es la cuenta de
 * StylerNow (suscripciones y cobros de plataforma).
 */
export async function sincronizarNotificacion(
  idTransaccion: string,
  origen: OrigenNotificacion = {}
): Promise<{ resultado: ResultadoSincronizacion; traza: TrazaSincronizacion }> {
  const traza: TrazaSincronizacion = { pagoId: null, negocioId: null, estadoProveedor: null, liveMode: null };

  let conexionId = origen.conexionId ?? null;
  let candidatas: string[] | null = null;
  if (!conexionId && origen.cuentaVendedor) {
    candidatas = await conexionesDeCuenta(origen.cuentaVendedor);
    if (candidatas.length === 0) {
      return { resultado: { estado: "SIN_CAMBIOS", motivo: "VENDEDOR_SIN_CONEXION" }, traza };
    }
    conexionId = candidatas[0]; // todas son de la misma cuenta de Mercado Pago: cualquier token la consulta
  }

  const token = conexionId ? await tokenDeConexion(conexionId) : undefined;
  const pasarela = await obtenerPago(idTransaccion, token);
  traza.estadoProveedor = pasarela.estadoCrudo;
  traza.liveMode = pasarela.liveMode;

  if (candidatas && pasarela.collectorId !== origen.cuentaVendedor) {
    return { resultado: { estado: "SIN_CAMBIOS", motivo: "PAGO_VENDEDOR_NO_COINCIDE" }, traza };
  }

  const ref = pasarela.referenciaExterna;
  // Venta propia del vendedor, no creada por StylerNow (nuestras referencias son el UUID del pago).
  if (candidatas && !(ref && /^[0-9a-f-]{36}$/i.test(ref))) {
    return { resultado: { estado: "SIN_CAMBIOS", motivo: "PAGO_AJENO_A_STYLERNOW" }, traza };
  }
  if (candidatas && ref) {
    // El pago decide cuál de las conexiones de esa cuenta es la suya.
    const { data } = await (createAdminClient() as unknown as FromPago).from("pago").select("conexion_pago_id").eq("id", ref).maybeSingle();
    const suya = (data as { conexion_pago_id: string | null } | null)?.conexion_pago_id ?? null;
    if (suya && candidatas.includes(suya)) conexionId = suya;
  }

  const resultado = await sincronizarConPago(pasarela, token, conexionId, { reembolsarHuerfano: !candidatas });

  if (ref && /^[0-9a-f-]{36}$/i.test(ref)) {
    const { data } = await (createAdminClient() as unknown as FromPago).from("pago").select("id, negocio_id").eq("id", ref).maybeSingle();
    const f = data as { id: string; negocio_id: string | null } | null;
    traza.pagoId = f?.id ?? null;
    traza.negocioId = f?.negocio_id ?? null;
  }
  return { resultado, traza };
}

type FromPago = {
  from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } };
};

export async function sincronizarDesdeTransaccion(
  idTransaccion: string,
  conexionId: string | null = null
): Promise<ResultadoSincronizacion> {
  const token = conexionId ? await tokenDeConexion(conexionId) : undefined;
  const pasarela = await obtenerPago(idTransaccion, token);
  return sincronizarConPago(pasarela, token, conexionId, { reembolsarHuerfano: true });
}

async function sincronizarConPago(
  pasarela: PagoPasarela,
  token: string | undefined,
  conexionId: string | null,
  opciones: { reembolsarHuerfano: boolean }
): Promise<ResultadoSincronizacion> {
  const pagoId = pasarela.referenciaExterna;

  const admin = createAdminClient();

  // Webhook cuyo `external_reference` no corresponde a ningún `pago` conocido:
  // se registra como HUERFANO y pasa a revisión (sin reembolso automático)
  // (05-API/06_Webhooks.md, caso límite — nunca se descarta en silencio).
  const { data: pagoFila } =
    pagoId && /^[0-9a-f-]{36}$/i.test(pagoId)
      ? await (admin as unknown as {
          from: (t: string) => {
            select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } };
          };
        })
          .from("pago")
          .select("id, conexion_pago_id")
          .eq("id", pagoId)
          .maybeSingle()
      : { data: null };
  const pago = pagoFila as { id: string; conexion_pago_id: string | null } | null;

  if (pago && (pago.conexion_pago_id ?? null) !== (conexionId ?? null)) {
    await admin.from("evento_auditoria").insert({
      entidad_tipo: "pago",
      entidad_id: pago.id,
      accion: "WEBHOOK_CUENTA_NO_COINCIDE",
      actor_tipo: "SISTEMA",
      payload_despues: { id_transaccion: pasarela.id, conexion_notificada: conexionId },
    });
    return { estado: "SIN_CAMBIOS", motivo: "CUENTA_NO_COINCIDE" };
  }

  if (!pago) {
    await admin.from("evento_auditoria").insert({
      entidad_tipo: "pago",
      entidad_id: null,
      accion: "WEBHOOK_HUERFANO",
      actor_tipo: "SISTEMA",
      payload_despues: {
        id_transaccion: pasarela.id,
        external_reference: pagoId,
        status: pasarela.estadoCrudo,
        monto: pasarela.monto,
      },
    });

    // Cuenta identificada solo por el user_id del aviso (URL del panel): puede tener ventas ajenas a StylerNow; se deja el motivo propio.
    if (!opciones.reembolsarHuerfano) return { estado: "REQUIERE_REVISION", motivo: "HUERFANO_CUENTA_VENDEDOR" };
    // Decisión del propietario (2026-11-22): TODO huérfano va a revisión, sin reembolso automático. Un pago que no corresponde a ningún
    // `pago` conocido (referencia con forma de UUID, «ADIC-<lote>», de otro concepto o de un flujo futuro) puede ser una venta legítima
    // o un cobro del mismo vendedor: se registra arriba (WEBHOOK_HUERFANO) y SuperAdmin decide con la cola auditable. Devolver dinero
    // a ciegas desde el servidor es irreversible; el reembolso, si procede, lo ejecuta una persona.
    const uuidLike = !!pagoId && /^[0-9a-f-]{36}$/i.test(pagoId);
    return { estado: "REQUIERE_REVISION", motivo: uuidLike ? "HUERFANO_A_REVISION" : "REFERENCIA_NO_RECONOCIDA" };
  }

  return aplicar(pago.id, pasarela);
}

/**
 * Avisa a la base que Mercado Pago dejó el pago de un adicional «pendiente». Es un efecto lateral de solo-lectura de estado:
 * si falla, no se interrumpe la conciliación (el estado real se vuelve a leer en la siguiente notificación o en el cron).
 */
async function marcarAdicionalPendiente(pagoId: string, idTransaccion: string): Promise<void> {
  try {
    // La función es de la migración 173 (aún no está en los tipos generados).
    const admin = createAdminClient() as unknown as {
      rpc: (n: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }>;
    };
    await admin.rpc("adicional_marcar_pago_pendiente_srv", { p_pago_id: pagoId, p_id_transaccion: idTransaccion });
  } catch (e) {
    console.error("[adicionales] no se pudo marcar el pago como pendiente", pagoId, e instanceof Error ? e.message : e);
  }
}
