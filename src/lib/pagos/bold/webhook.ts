import "server-only";

import { createHash } from "node:crypto";
import { enviarAlertaOperativa, type DetalleAlerta } from "@/lib/observabilidad/alertas";
import { ErrorBold, llaveSecretaBold } from "./cliente";
import { verificarFirmaBold } from "./firma";
import { adminBold, confirmarCobroBold, registroPorReferencia, type AdminBold, type RegistroBold, type TrazaBold } from "./servicio";

/**
 * POST /api/webhooks/bold — notificaciones de Bold.
 *
 * Orden obligatorio (cero confianza en el cuerpo):
 *  1. La llave de la firma la decide el REGISTRO guardado del cobro (`is_sandbox`), no el webhook:
 *     pruebas → llave vacía (así firma Bold en pruebas); producción → `BOLD_SECRET_KEY`.
 *  2. Firma inválida → 401, sin registrar ni procesar nada.
 *  3. Registro idempotente en `webhook_evento` (reintentos y duplicados no repiten efectos).
 *  4. Respuesta 200 inmediata; el efecto se aplica después (`despues`) y SIEMPRE tras volver a consultar el
 *     enlace a Bold con la llave de identidad: una firma con llave vacía la puede fabricar cualquiera, así que
 *     por sí sola nunca activa un plan. El tipo de evento del cuerpo es solo una pista.
 *  5. Si algo falla, el evento queda pendiente y la conciliación (cron) y el sondeo del modal lo recuperan.
 */

const PROVEEDOR = "BOLD";
const MAX_CUERPO = 64 * 1024;

interface CuerpoBold {
  id?: unknown;
  type?: unknown;
  data?: { payment_id?: unknown; merchant_id?: unknown; metadata?: { reference?: unknown } | null } | null;
}

const texto = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : null);

export interface OpcionesWebhookBold {
  /** `after` de Next en la ruta real; las pruebas lo reemplazan para esperar el efecto. */
  despues?: (tarea: () => Promise<void>) => void;
  admin?: AdminBold;
  confirmar?: typeof confirmarCobroBold;
}

export async function procesarWebhookBold(request: Request, opciones: OpcionesWebhookBold = {}): Promise<Response> {
  const admin = opciones.admin ?? adminBold();
  const confirmar = opciones.confirmar ?? confirmarCobroBold;
  const despues = opciones.despues ?? ((t) => void t());

  const crudo = await request.text();
  if (crudo.length > MAX_CUERPO) return new Response("demasiado grande", { status: 413 });
  const firma = request.headers.get("x-bold-signature");

  let cuerpo: CuerpoBold | null = null;
  try {
    cuerpo = JSON.parse(crudo) as CuerpoBold;
  } catch {
    cuerpo = null;
  }
  if (!cuerpo || typeof cuerpo !== "object") return new Response("cuerpo inválido", { status: 400 });

  const tipo = (texto(cuerpo.type, 40) ?? "SIN_TIPO").toUpperCase();
  const referencia = texto(cuerpo.data?.metadata?.reference, 100);
  const idPago = texto(cuerpo.data?.payment_id, 80);
  const idComercio = texto(cuerpo.data?.merchant_id, 80);

  const alertar = (codigo: string, detalle: DetalleAlerta = {}, severidad: "warning" | "error" = "error") =>
    enviarAlertaOperativa({ tipo: "WEBHOOK_ERROR", titulo: `Webhook Bold: ${codigo}`, detalle: { codigo, tipo, ...detalle }, severidad });

  // ── 1 y 2 · Autenticidad con la llave que corresponde al registro guardado ────────────────────────
  const registro: RegistroBold | null = referencia ? await registroPorReferencia(admin, referencia).catch(() => null) : null;
  const secreta = llaveSecretaBold();
  let etiquetaFirma: "VALIDA" | "SIN_SECRETO_LOCAL";
  if (registro) {
    if (registro.is_sandbox) {
      if (!verificarFirmaBold(crudo, firma, "")) return rechazarFirma(alertar, referencia);
      etiquetaFirma = "SIN_SECRETO_LOCAL";
    } else {
      if (!secreta) {
        console.error("[webhook bold] BOLD_SECRET_KEY no configurada: notificación de un cobro real rechazada");
        await alertar("SECRETO_NO_CONFIGURADO", { referencia: referencia ?? "sin-referencia" });
        return new Response("webhook no configurado", { status: 503 });
      }
      if (!verificarFirmaBold(crudo, firma, secreta)) return rechazarFirma(alertar, referencia);
      etiquetaFirma = "VALIDA";
    }
  } else {
    // Cobro que no conocemos: solo se acepta si trae firma de producción válida (una firma de llave vacía nunca vale aquí).
    if (!secreta || !verificarFirmaBold(crudo, firma, secreta)) return rechazarFirma(alertar, referencia);
    etiquetaFirma = "VALIDA";
  }

  // ── 3 · Registro idempotente ────────────────────────────────────────────────────────────────────
  const requestId = texto(cuerpo.id, 120) ?? `sha256:${createHash("sha256").update(crudo).digest("hex")}`;
  const reg = await admin.rpc("webhook_registrar", {
    p_proveedor: PROVEEDOR,
    p_request_id: requestId,
    p_data_id: idPago ?? referencia,
    p_topico: tipo,
    p_conexion_id: null,
  });
  if (reg.error) {
    console.error("[webhook bold] no se pudo registrar la notificación", reg.error.message);
    await alertar("REGISTRO_NO_DISPONIBLE", { request_id: requestId.slice(0, 60) });
    return new Response("registro no disponible", { status: 500 }); // Bold reintenta
  }
  if (reg.data === false) return Response.json({ recibido: true, duplicado: true });

  const resultado = async (procesado: boolean, res: string, traza?: Partial<TrazaBold>, error?: string) => {
    const { error: e } = await admin.rpc("webhook_registrar_resultado", {
      p_proveedor: PROVEEDOR,
      p_request_id: requestId,
      p_procesado: procesado,
      p_resultado: res,
      p_firma: etiquetaFirma,
      p_negocio_id: traza?.negocioId ?? registro?.negocio_id ?? null,
      p_pago_id: traza?.pagoId ?? registro?.pago_id ?? null,
      p_estado_proveedor: traza?.estadoProveedor ?? tipo,
      p_live_mode: registro ? !registro.is_sandbox : null,
      p_error: error ?? null,
    });
    if (e) console.error("[webhook bold] no se pudo guardar el resultado", e.message);
  };

  // ── 4 · Respuesta rápida y efecto verificado ────────────────────────────────────────────────────
  if (!registro) {
    await resultado(true, "COBRO_DESCONOCIDO");
    return Response.json({ recibido: true, ignorado: "cobro-desconocido" });
  }

  const tarea = async () => {
    try {
      if (tipo === "SALE_APPROVED" || tipo === "SALE_REJECTED") {
        const { resultado: r, traza } = await confirmar(registro.pago_id, { idTransaccionWebhook: idPago, idComercioWebhook: idComercio, admin });
        const etiqueta = "motivo" in r ? `${r.estado}:${r.motivo}` : r.estado;
        await resultado(true, etiqueta, traza);
        if (r.estado === "REQUIERE_REVISION") await alertar(`REQUIERE_REVISION:${r.motivo}`, { pago_id: registro.pago_id }, "warning");
        return;
      }
      if (tipo === "VOID_APPROVED") {
        // Devolución o anulación hecha en Bold: StylerNow no mueve dinero solo; queda para decisión de una persona.
        await admin.rpc("pago_revision_abrir", {
          p_pago_id: registro.pago_id,
          p_tipo: "REEMBOLSO_EXTERNO",
          p_id_transaccion: idPago ?? registro.payment_link,
          p_detalle: { origen: "BOLD", evento: tipo },
        });
        await resultado(true, "ANULACION_REQUIERE_REVISION");
        await alertar("ANULACION_REQUIERE_REVISION", { pago_id: registro.pago_id }, "warning");
        return;
      }
      await resultado(true, tipo === "VOID_REJECTED" ? "ANULACION_RECHAZADA" : `IGNORADO:${tipo}`.slice(0, 60));
    } catch (e) {
      const codigo = e instanceof ErrorBold ? e.codigo : "ERROR_INTERNO";
      // Permanente (404/400/llave): no se reintenta. Transitorio: queda pendiente y lo recupera la conciliación.
      const permanente = e instanceof ErrorBold && (e.status === 400 || e.status === 404 || e.codigo === "BOLD_ESTADO_DESCONOCIDO");
      await resultado(permanente, codigo, undefined, e instanceof Error ? e.message : String(e));
      console.error("[webhook bold] fallo procesando", { tipo, codigo });
      await alertar(codigo, { pago_id: registro.pago_id }, permanente ? "warning" : "error");
    }
  };
  despues(tarea);
  return Response.json({ recibido: true });
}

async function rechazarFirma(alertar: (c: string, d?: DetalleAlerta, s?: "warning" | "error") => Promise<unknown>, referencia: string | null) {
  console.error("[webhook bold] firma inválida");
  await alertar("FIRMA_INVALIDA", { referencia: referencia ?? "sin-referencia" }, "warning");
  return new Response("firma inválida", { status: 401 });
}
