import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { leerCredenciales } from "./credenciales";
import { CHECKOUT_WOMPI, ErrorWompi, consultarPorReferencia, consultarTransaccion, entornoPermitido, type TransaccionWompi } from "./cliente";
import { firmaIntegridad } from "./firma";

type Rpc = { rpc: (n: string, a?: object) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } }; update: (v: object) => { eq: (c: string, v: string) => Promise<unknown> } } };
const admin = () => createAdminClient() as unknown as Rpc;

export class CobroWompiNoDisponible extends Error {}

interface PagoFila { id: string; negocio_id: string; monto: number; estado: string; pasarela: string | null; tipo: string }

/** Wompi cobra en centavos: el monto sale SIEMPRE de `pago.monto` (fijado por la base), nunca del cliente. */
export const montoEnCentavos = (monto: number) => Math.round(Number(monto) * 100);

/**
 * Crea el intento y devuelve la URL del Web Checkout oficial de Wompi (tarjeta, PSE, Nequi…). El cliente paga en Wompi y vuelve a `urlRetorno`
 * con `?id=<transacción>`; el estado real SIEMPRE se confirma por webhook o consultando a Wompi, nunca por ese retorno.
 */
export async function crearCheckoutWompi(d: { pagoId: string; urlRetorno: string; emailPagador?: string | null; expiraEn?: string | null }): Promise<{ url: string; referencia: string }> {
  const db = admin();
  const { data } = await db.from("pago").select("id, negocio_id, monto, estado, pasarela, tipo").eq("id", d.pagoId).maybeSingle();
  const pago = data as PagoFila | null;
  if (!pago) throw new CobroWompiNoDisponible("PAGO_NO_ENCONTRADO");
  if (pago.pasarela !== "WOMPI") throw new CobroWompiNoDisponible("PAGO_DE_OTRO_PROVEEDOR");
  if (pago.estado !== "PENDIENTE") throw new CobroWompiNoDisponible("PAGO_YA_PROCESADO");
  const cred = await leerCredenciales(pago.negocio_id, { soloActivas: true });
  if (!cred) throw new CobroWompiNoDisponible("El negocio no tiene Wompi activo. No se puede cobrar en línea.");
  if (!entornoPermitido(cred.entorno, pago.negocio_id)) throw new CobroWompiNoDisponible("ENTORNO_WOMPI_NO_PERMITIDO");

  const { data: ref, error } = await db.rpc("wompi_registrar_intento", { p_pago_id: pago.id });
  if (error || typeof ref !== "string") throw new CobroWompiNoDisponible("No pudimos iniciar el cobro. Intenta de nuevo.");
  const centavos = montoEnCentavos(pago.monto);
  const expiracion = d.expiraEn ? new Date(d.expiraEn).toISOString() : null;   // ISO 8601 UTC, parte de la firma
  const firma = firmaIntegridad({ referencia: ref, montoCentavos: centavos, moneda: "COP", expiracion, secreto: cred.secretoIntegridad });

  const q = new URLSearchParams({
    "public-key": cred.llavePublica, currency: "COP", "amount-in-cents": String(centavos), reference: ref, "signature:integrity": firma, "redirect-url": d.urlRetorno,
  });
  if (expiracion) q.set("expiration-time", expiracion);
  if (d.emailPagador) q.set("customer-data:email", d.emailPagador);
  await db.from("pago").update({ id_preferencia_pasarela: ref, entorno: cred.entorno }).eq("id", pago.id);
  return { url: `${CHECKOUT_WOMPI}?${q.toString()}`, referencia: ref };
}

export type ResultadoWompi =
  | { estado: "APROBADO"; reservaId: string | null }
  | { estado: "RECHAZADO"; reservaId: string | null }
  | { estado: "PENDIENTE" }
  | { estado: "SIN_CAMBIOS"; motivo: string }
  | { estado: "REQUIERE_REVISION"; motivo: string };

async function abrirRevision(pagoId: string, tipo: string, idTransaccion: string, detalle: Record<string, unknown>) {
  const db = admin();
  // La cola `pago_revision` es de los cobros de StylerNow y devuelve null para cobros de barbería: por eso la discrepancia
  // SIEMPRE se deja además en la auditoría (insertable solo por el servidor), para que nunca quede sin rastro.
  const { data } = await db.from("pago").select("negocio_id").eq("id", pagoId).maybeSingle();
  const negocioId = (data as { negocio_id: string } | null)?.negocio_id ?? null;
  await (createAdminClient() as unknown as { from: (t: string) => { insert: (v: object) => Promise<{ error: { message: string } | null }> } })
    .from("evento_auditoria")
    .insert({ entidad_tipo: "pago", entidad_id: pagoId, accion: `WOMPI_${tipo}`, actor_tipo: "SISTEMA", negocio_id: negocioId, payload_despues: { id_transaccion: idTransaccion, ...detalle } })
    .then((r) => { if (r.error) console.error("[wompi] no se pudo auditar", pagoId, tipo, r.error.message); });
  const { error } = await db.rpc("pago_revision_abrir", { p_pago_id: pagoId, p_tipo: tipo, p_id_transaccion: idTransaccion, p_detalle: detalle });
  if (error) console.error("[wompi] no se pudo abrir la revisión", pagoId, tipo, error.message);
}

/**
 * Confirma un cobro consultando a Wompi con la llave de la barbería dueña y aplicándolo con `aplicar_evento_pago` (idempotente).
 * Defensas: la referencia debe ser un intento de ESTE pago, y monto y moneda deben coincidir con lo que fijó la base.
 */
export async function sincronizarWompi(pagoId: string, transaccionId?: string | null): Promise<ResultadoWompi> {
  const db = admin();
  const { data } = await db.from("pago").select("id, negocio_id, monto, estado, pasarela, tipo").eq("id", pagoId).maybeSingle();
  const pago = data as PagoFila | null;
  if (!pago || pago.pasarela !== "WOMPI") return { estado: "SIN_CAMBIOS", motivo: "NO_ES_WOMPI" };
  const cred = await leerCredenciales(pago.negocio_id);
  if (!cred) return { estado: "SIN_CAMBIOS", motivo: "SIN_CREDENCIALES" };

  // Sin id de transacción (webhook que no llegó y retorno sin `?id=`): se busca por la referencia del último intento, que Wompi sí permite consultar.
  let tx: TransaccionWompi | null = null;
  try {
    if (transaccionId) tx = await consultarTransaccion(cred.entorno, cred.llavePrivada, transaccionId);
    else {
      const { data: i } = await (createAdminClient() as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { order: (c: string, o: object) => { limit: (n: number) => Promise<{ data: Array<{ referencia: string }> | null }> } } } } })
        .from("wompi_intento").select("referencia").eq("pago_id", pagoId).order("n", { ascending: false }).limit(1);
      const ref = i?.[0]?.referencia;
      if (ref) tx = await consultarPorReferencia(cred.entorno, cred.llavePrivada, ref);
    }
  } catch (e) { return { estado: "SIN_CAMBIOS", motivo: e instanceof ErrorWompi ? e.codigo : "WOMPI_ERROR" }; }
  if (!tx) return { estado: "PENDIENTE" };

  // La transacción debe pertenecer a un intento de ESTE pago (impide aplicar la transacción de otro pago o de otra barbería).
  const { data: intento } = await (createAdminClient() as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } } } })
    .from("wompi_intento").select("referencia").eq("referencia", tx.reference).eq("pago_id", pagoId).maybeSingle();
  if (!intento) {
    await abrirRevision(pagoId, "CUENTA_NO_COINCIDE", tx.id, { motivo: "REFERENCIA_AJENA", referencia: tx.reference });
    return { estado: "REQUIERE_REVISION", motivo: "REFERENCIA_NO_COINCIDE" };
  }
  await db.rpc("wompi_intento_actualizar", { p_referencia: tx.reference, p_transaccion_id: tx.id, p_estado: tx.status });

  if (tx.status === "PENDING") return { estado: "PENDIENTE" };
  if (tx.currency !== "COP" || tx.amount_in_cents !== montoEnCentavos(pago.monto)) {
    await abrirRevision(pagoId, "MONTO_NO_COINCIDE", tx.id, { esperado_centavos: montoEnCentavos(pago.monto), recibido_centavos: tx.amount_in_cents, moneda: tx.currency });
    return { estado: "REQUIERE_REVISION", motivo: "MONTO_NO_COINCIDE" };
  }
  if (tx.status === "VOIDED" && pago.estado === "APROBADO") {
    await abrirRevision(pagoId, "REEMBOLSO_EXTERNO", tx.id, { estado: tx.status });
    return { estado: "REQUIERE_REVISION", motivo: "ANULADO_EN_WOMPI" };
  }
  const estado = tx.status === "APPROVED" ? "APROBADO" : ["DECLINED", "ERROR", "VOIDED"].includes(tx.status) ? "RECHAZADO" : null;
  if (!estado) return { estado: "SIN_CAMBIOS", motivo: `ESTADO_DESCONOCIDO:${tx.status}` };

  const { data: r, error } = await db.rpc("aplicar_evento_pago", {
    p_pago_id: pagoId, p_id_transaccion: tx.id, p_estado: estado,
    p_payload: { id: tx.id, status: tx.status, payment_method_type: tx.payment_method_type ?? null, transaction_amount: Math.round(tx.amount_in_cents / 100), live_mode: cred.entorno === "PRODUCCION" },
  });
  if (error) throw new Error(`aplicar_evento_pago: ${error.message}`);
  const res = (r ?? {}) as { procesado?: boolean; requiere_reembolso?: boolean; motivo?: string; reserva_id?: string | null };
  if (!res.procesado && (res.motivo === "DOBLE_COBRO_EN_REVISION" || res.motivo === "PAGO_TARDIO_EN_REVISION")) return { estado: "REQUIERE_REVISION", motivo: res.motivo };
  if (!res.procesado) return { estado: "SIN_CAMBIOS", motivo: res.motivo ?? "SIN_EFECTO" };
  // Pago aprobado después de expirar la reserva: Wompi solo anula tarjetas por API, así que la devolución la hace la barbería: queda en revisión.
  if (res.requiere_reembolso) {
    await abrirRevision(pagoId, "REEMBOLSO_EXTERNO", tx.id, { motivo: "PAGO_TARDIO", devolver_desde_wompi: true });
    return { estado: "REQUIERE_REVISION", motivo: "PAGO_TARDIO_DEVOLUCION_MANUAL" };
  }
  return estado === "APROBADO" ? { estado: "APROBADO", reservaId: res.reserva_id ?? null } : { estado: "RECHAZADO", reservaId: res.reserva_id ?? null };
}
