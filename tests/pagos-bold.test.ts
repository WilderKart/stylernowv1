/**
 * Bold API Link de Pagos — pruebas unitarias con Bold SIMULADO (no hay llaves reales ni red).
 * Cubren: firma del webhook, cliente de la API, confirmación del cobro (monto, ambiente, enlace), webhook completo
 * (llave según el registro, idempotencia, firmas falsas), secretos fuera del bundle y regresión de Mercado Pago.
 * La lógica en base de datos se prueba aparte: tests/sql/pagos_bold_228.sql.
 */
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const alerta = vi.fn(async () => "enviada");
vi.mock("@/lib/observabilidad/alertas", () => ({ enviarAlertaOperativa: (...a: unknown[]) => alerta(...(a as [])) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { BOLD_API_BASE, BoldNoConfigurado, ErrorBold, boldConfigurado, crearEnlaceBold, obtenerEnlaceBold, type EnlaceBold } from "@/lib/pagos/bold/cliente";
import { firmaBold, verificarFirmaBold } from "@/lib/pagos/bold/firma";
import { confirmarCobroBold, consultadoRecientemente, type AdminBold, type RegistroBold } from "@/lib/pagos/bold/servicio";
import { procesarWebhookBold } from "@/lib/pagos/bold/webhook";

const SECRETO = "llave-secreta-de-produccion-ficticia";
const PAGO = "11111111-1111-4111-8111-111111111111";
const NEGOCIO = "22222222-2222-4222-8222-222222222222";

function registro(sobre: Partial<RegistroBold> = {}): RegistroBold {
  return {
    pago_id: PAGO, negocio_id: NEGOCIO, payment_link: "LNK_TEST0001", checkout_url: "https://checkout.bold.co/payment/LNK_TEST0001",
    referencia: "SN111111111111", monto: 139900, is_sandbox: true, estado_enlace: "ACTIVE", transaction_id: null, ...sobre,
  };
}
function enlace(sobre: Partial<EnlaceBold> = {}): EnlaceBold {
  return { id: "LNK_TEST0001", estado: "PAID", esSandbox: true, total: 139900, moneda: "COP", medioPago: "PSE", idTransaccion: "TX-1", idComercio: "M-1", ...sobre };
}

type Llamada = { n: string; a: Record<string, unknown> };
function fakeAdmin(reg: RegistroBold | null, opciones: { aplicar?: unknown; registrar?: boolean; pago?: Record<string, unknown> | null; conocido?: string | null } = {}) {
  const llamadas: Llamada[] = [];
  const vistos = new Set<string>();
  const admin: AdminBold = {
    from: (tabla: string) => ({
      select: () => ({
        eq: (_c: string, v: string) => ({
          maybeSingle: async () => {
            if (tabla === "pago") {
              const base = reg ? { id: reg.pago_id, negocio_id: reg.negocio_id, monto: reg.monto, pasarela: "BOLD", metadata: { concepto: "PLAN" } } : null;
              return { data: opciones.pago === undefined ? base : opciones.pago, error: null };
            }
            return { data: reg && (v === reg.pago_id || v === reg.payment_link || v === reg.referencia) ? reg : null, error: null };
          },
        }),
      }),
    }),
    rpc: async (n: string, a: object) => {
      llamadas.push({ n, a: a as Record<string, unknown> });
      if (n === "webhook_registrar") {
        const id = String((a as { p_request_id: string }).p_request_id);
        const nuevo = !vistos.has(id);
        vistos.add(id);
        return { data: opciones.registrar === false ? false : nuevo, error: null };
      }
      if (n === "bold_comercio_conocido") return { data: opciones.conocido ?? null, error: null };
      if (n === "bold_aplicar_evento") return { data: opciones.aplicar ?? { procesado: true }, error: null };
      return { data: null, error: null };
    },
  };
  return { admin, llamadas };
}

function evento(tipo: string, referencia: string | null, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ id: `evt-${Math.random().toString(36).slice(2)}`, type: tipo, data: { payment_id: "PAY-1", metadata: { reference: referencia } }, ...extra });
}
function pedido(cuerpo: string, llave: string | null, firmaExplicita?: string) {
  const firma = firmaExplicita ?? (llave === null ? undefined : firmaBold(cuerpo, llave));
  return new Request("https://app.stylernow.com/api/webhooks/bold", { method: "POST", body: cuerpo, headers: firma ? { "x-bold-signature": firma } : {} });
}

beforeEach(() => {
  alerta.mockClear();
  vi.stubEnv("BOLD_API_KEY", "llave-identidad-ficticia");
  vi.stubEnv("BOLD_SECRET_KEY", SECRETO);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("firma x-bold-signature", () => {
  it("HMAC-SHA256 en hex sobre el Base64 del cuerpo crudo (vector independiente)", () => {
    const cuerpo = '{"hola":"mundo"}';
    const esperado = createHmac("sha256", "k").update(Buffer.from(cuerpo).toString("base64")).digest("hex");
    expect(firmaBold(cuerpo, "k")).toBe(esperado);
    expect(verificarFirmaBold(cuerpo, esperado, "k")).toBe(true);
  });
  it("llave vacía (pruebas) y llave secreta (producción) producen firmas distintas", () => {
    expect(firmaBold("x", "")).not.toBe(firmaBold("x", SECRETO));
    expect(verificarFirmaBold("x", firmaBold("x", ""), "")).toBe(true);
    expect(verificarFirmaBold("x", firmaBold("x", ""), SECRETO)).toBe(false);
  });
  it("rechaza cuerpo alterado, firma ausente, no hexadecimal o de otra longitud", () => {
    const f = firmaBold("original", SECRETO);
    expect(verificarFirmaBold("alterado", f, SECRETO)).toBe(false);
    expect(verificarFirmaBold("original", null, SECRETO)).toBe(false);
    expect(verificarFirmaBold("original", "zz".repeat(32), SECRETO)).toBe(false);
    expect(verificarFirmaBold("original", f.slice(2), SECRETO)).toBe(false);
    expect(verificarFirmaBold("original", "", SECRETO)).toBe(false);
  });
  it("acepta la firma en mayúsculas", () => {
    expect(verificarFirmaBold("a", firmaBold("a", "k").toUpperCase(), "k")).toBe(true);
  });
});

describe("cliente de la API", () => {
  const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status });
  it("la URL base es una constante y no depende de variables de entorno", () => {
    expect(BOLD_API_BASE).toBe("https://integrations.api.bold.co");
    const fuente = readFileSync("src/lib/pagos/bold/cliente.ts", "utf8");
    expect(fuente).not.toMatch(/BOLD_ENVIRONMENT|BOLD_API_BASE_URL/);
  });
  it("crea un enlace de monto cerrado en COP con x-api-key y devuelve id y URL de checkout", async () => {
    const f = vi.fn(async () => respuesta({ payload: { payment_link: "LNK_ABCD1234", url: "https://checkout.bold.co/payment/LNK_ABCD1234" }, errors: [] }));
    vi.stubGlobal("fetch", f);
    const r = await crearEnlaceBold({ monto: 139900, descripcion: "Plan STUDIO", urlRetorno: "https://app.stylernow.com/panel/suscripcion" });
    expect(r).toEqual({ id: "LNK_ABCD1234", url: "https://checkout.bold.co/payment/LNK_ABCD1234" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://integrations.api.bold.co/online/link/v1");
    expect((init.headers as Record<string, string>).Authorization).toBe("x-api-key llave-identidad-ficticia");
    const cuerpo = JSON.parse(String(init.body));
    expect(cuerpo.amount_type).toBe("CLOSE");
    expect(cuerpo.amount).toEqual({ currency: "COP", total_amount: 139900, tip_amount: 0 });
    expect(cuerpo.expiration_date).toBeUndefined();
  });
  it("rechaza montos inválidos antes de llamar a Bold", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await expect(crearEnlaceBold({ monto: 0, descripcion: "x", urlRetorno: null })).rejects.toThrow("BOLD_MONTO_INVALIDO");
    await expect(crearEnlaceBold({ monto: 10.5, descripcion: "x", urlRetorno: null })).rejects.toThrow("BOLD_MONTO_INVALIDO");
    expect(f).not.toHaveBeenCalled();
  });
  it("rechaza una URL de checkout que no es de Bold", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({ payload: { payment_link: "LNK_ABCD1234", url: "https://evil.example/pay" } })));
    await expect(crearEnlaceBold({ monto: 1000, descripcion: "x", urlRetorno: null })).rejects.toThrow("BOLD_RESPUESTA_INVALIDA");
  });
  it("sin BOLD_API_KEY no llama a la red", async () => {
    vi.stubEnv("BOLD_API_KEY", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(boldConfigurado()).toBe(false);
    await expect(obtenerEnlaceBold("LNK_ABCD1234")).rejects.toBeInstanceOf(BoldNoConfigurado);
    expect(f).not.toHaveBeenCalled();
  });
  it("lee estado y ambiente del enlace; si Bold no informa is_sandbox queda en null (nunca se asume)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({ payload: { id: "LNK_ABCD1234", status: "paid", total: 1000, is_sandbox: true, payment_method: "PSE", transaction_id: "T1" } })));
    expect(await obtenerEnlaceBold("LNK_ABCD1234")).toMatchObject({ estado: "PAID", esSandbox: true, total: 1000, idTransaccion: "T1" });
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({ payload: { id: "LNK_ABCD1234", status: "ACTIVE", total: 1000 } })));
    expect((await obtenerEnlaceBold("LNK_ABCD1234")).esSandbox).toBeNull();
  });
  it("estado desconocido, id con caracteres raros, 401 y red caída", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({ payload: { status: "RARO" } })));
    await expect(obtenerEnlaceBold("LNK_ABCD1234")).rejects.toThrow("BOLD_ESTADO_DESCONOCIDO");
    await expect(obtenerEnlaceBold("../etc/passwd")).rejects.toThrow("BOLD_ID_INVALIDO");
    vi.stubGlobal("fetch", vi.fn(async () => respuesta({}, 401)));
    await expect(obtenerEnlaceBold("LNK_ABCD1234")).rejects.toMatchObject({ codigo: "BOLD_LLAVE_RECHAZADA" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("red"); }));
    await expect(obtenerEnlaceBold("LNK_ABCD1234")).rejects.toMatchObject({ codigo: "BOLD_SIN_RESPUESTA" });
  });
});

describe("confirmarCobroBold (verificación contra Bold antes de activar)", () => {
  const aplicados = (l: Llamada[]) => l.filter((x) => x.n === "bold_aplicar_evento");
  it("PAID con enlace, monto, moneda y ambiente correctos → aprueba con el id de transacción de Bold", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace() });
    expect(r.resultado.estado).toBe("APROBADO");
    const a = aplicados(llamadas)[0].a;
    expect(a).toMatchObject({ p_pago_id: PAGO, p_id_transaccion: "TX-1", p_estado: "APROBADO" });
    expect(a.p_payload).toMatchObject({ transaction_amount: 139900, live_mode: false });
  });
  it("monto distinto al guardado → revisión, nada se activa", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ total: 1000 }) });
    expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "MONTO_NO_COINCIDE" });
    expect(aplicados(llamadas)).toHaveLength(0);
    expect(llamadas.some((l) => l.n === "pago_revision_abrir" && l.a.p_tipo === "MONTO_NO_COINCIDE")).toBe(true);
  });
  it("Bold sin monto en la consulta → no se puede validar → revisión", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ total: null }) });
    expect(r.resultado.estado).toBe("REQUIERE_REVISION");
    expect(aplicados(llamadas)).toHaveLength(0);
  });
  it("moneda distinta de COP → revisión", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ moneda: "USD" }) });
    expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "MONEDA_NO_COINCIDE" });
    expect(aplicados(llamadas)).toHaveLength(0);
  });
  it("ambiente que no se puede verificar → bloquea la activación", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ esSandbox: null }) });
    expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "AMBIENTE_NO_VERIFICADO" });
    expect(aplicados(llamadas)).toHaveLength(0);
  });
  it("Bold dice producción pero el registro guardado es de pruebas (o al revés) → revisión", async () => {
    for (const [guardado, bold] of [[true, false], [false, true]] as const) {
      const { admin, llamadas } = fakeAdmin(registro({ is_sandbox: guardado }));
      const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ esSandbox: bold }) });
      expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "AMBIENTE_CAMBIO" });
      expect(aplicados(llamadas)).toHaveLength(0);
    }
  });
  it("el enlace consultado debe ser el guardado", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ id: "LNK_OTRO9999" }) });
    expect(r.resultado).toEqual({ estado: "SIN_CAMBIOS", motivo: "ENLACE_NO_COINCIDE" });
    expect(aplicados(llamadas)).toHaveLength(0);
  });
  it("ACTIVE y PROCESSING siguen pendientes; REJECTED, CANCELLED y EXPIRED cierran el cobro", async () => {
    for (const e of ["ACTIVE", "PROCESSING"] as const) {
      const { admin, llamadas } = fakeAdmin(registro());
      expect((await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ estado: e, idTransaccion: null }) })).resultado.estado).toBe("PENDIENTE");
      expect(aplicados(llamadas)).toHaveLength(0);
    }
    for (const e of ["REJECTED", "CANCELLED", "EXPIRED"] as const) {
      const { admin, llamadas } = fakeAdmin(registro());
      expect((await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ estado: e, idTransaccion: null }) })).resultado.estado).toBe("RECHAZADO");
      expect(aplicados(llamadas)[0].a.p_estado).toBe("RECHAZADO");
    }
  });
  it("sin id de transacción usa uno determinista (la repetición es idempotente)", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ idTransaccion: null }) });
    expect(aplicados(llamadas)[0].a.p_id_transaccion).toBe("link:LNK_TEST0001");
  });
  it("motivo de revisión de la base se propaga; los demás son SIN_CAMBIOS", async () => {
    let f = fakeAdmin(registro(), { aplicar: { procesado: false, motivo: "DOBLE_COBRO_EN_REVISION" } });
    expect((await confirmarCobroBold(PAGO, { admin: f.admin, consultar: async () => enlace() })).resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "DOBLE_COBRO_EN_REVISION" });
    f = fakeAdmin(registro(), { aplicar: { procesado: false, motivo: "YA_PROCESADO" } });
    expect((await confirmarCobroBold(PAGO, { admin: f.admin, consultar: async () => enlace() })).resultado.estado).toBe("SIN_CAMBIOS");
  });
  it("asociación: el cobro debe ser de Bold, del mismo negocio y del mismo monto que el enlace", async () => {
    for (const pago of [
      { id: PAGO, negocio_id: "99999999-9999-4999-8999-999999999999", monto: 139900, pasarela: "BOLD", metadata: { concepto: "PLAN" } },
      { id: PAGO, negocio_id: NEGOCIO, monto: 5, pasarela: "BOLD", metadata: { concepto: "PLAN" } },
      { id: PAGO, negocio_id: NEGOCIO, monto: 139900, pasarela: "MERCADOPAGO", metadata: { concepto: "PLAN" } },
    ]) {
      const { admin, llamadas } = fakeAdmin(registro(), { pago });
      const consultar = vi.fn(async () => enlace());
      const r = await confirmarCobroBold(PAGO, { admin, consultar });
      expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "ASOCIACION_NO_COINCIDE" });
      expect(aplicados(llamadas)).toHaveLength(0);
    }
  });
  it("comercio: webhook y consulta con comercios distintos → revisión", async () => {
    const { admin, llamadas } = fakeAdmin(registro());
    const r = await confirmarCobroBold(PAGO, { admin, consultar: async () => enlace({ idComercio: "M-1" }), idComercioWebhook: "M-OTRO" });
    expect(r.resultado).toEqual({ estado: "REQUIERE_REVISION", motivo: "COMERCIO_NO_COINCIDE" });
    expect(aplicados(llamadas)).toHaveLength(0);
  });
  it("comercio: distinto del que ya cobró en ese ambiente, o ausente cuando ya hay uno conocido → revisión; igual → aprueba", async () => {
    let f = fakeAdmin(registro(), { conocido: "M-REAL" });
    expect((await confirmarCobroBold(PAGO, { admin: f.admin, consultar: async () => enlace({ idComercio: "M-1" }) })).resultado.estado).toBe("REQUIERE_REVISION");
    expect(aplicados(f.llamadas)).toHaveLength(0);
    f = fakeAdmin(registro(), { conocido: "M-1" });
    expect((await confirmarCobroBold(PAGO, { admin: f.admin, consultar: async () => enlace({ idComercio: null }) })).resultado.estado).toBe("REQUIERE_REVISION");
    f = fakeAdmin(registro(), { conocido: "M-1" });
    expect((await confirmarCobroBold(PAGO, { admin: f.admin, consultar: async () => enlace({ idComercio: "M-1" }) })).resultado.estado).toBe("APROBADO");
  });
  it("cobro sin enlace de Bold → no consulta ni aplica", async () => {
    const { admin, llamadas } = fakeAdmin(null);
    const consultar = vi.fn();
    expect((await confirmarCobroBold(PAGO, { admin, consultar })).resultado).toEqual({ estado: "SIN_CAMBIOS", motivo: "SIN_ENLACE_BOLD" });
    expect(consultar).not.toHaveBeenCalled();
    expect(llamadas).toHaveLength(0);
  });
});

describe("webhook POST /api/webhooks/bold", () => {
  const confirmarOk = () => vi.fn(async () => ({ resultado: { estado: "APROBADO" as const, reservaId: null }, traza: { pagoId: PAGO, negocioId: NEGOCIO, estadoProveedor: "PAID", esSandbox: true } }));
  const sincrono = (t: () => Promise<void>) => void pendientes.push(t());
  let pendientes: Promise<void>[] = [];
  beforeEach(() => { pendientes = []; });
  const correr = async (req: Request, f: ReturnType<typeof fakeAdmin>, confirmar = confirmarOk()) => {
    const res = await procesarWebhookBold(req, { admin: f.admin, confirmar: confirmar as never, despues: sincrono });
    await Promise.all(pendientes);
    return { res, confirmar };
  };

  it("registro de PRUEBAS: firma con llave vacía válida → 200 y se confirma contra Bold", async () => {
    const f = fakeAdmin(registro({ is_sandbox: true }));
    const cuerpo = evento("SALE_APPROVED", "LNK_TEST0001");
    const { res, confirmar } = await correr(pedido(cuerpo, ""), f);
    expect(res.status).toBe(200);
    expect(confirmar).toHaveBeenCalledTimes(1);
    const r = f.llamadas.find((l) => l.n === "webhook_registrar_resultado")!.a;
    expect(r).toMatchObject({ p_procesado: true, p_firma: "SIN_SECRETO_LOCAL", p_live_mode: false });
  });
  it("registro de PRODUCCIÓN: exige la llave secreta; la firma con llave vacía se rechaza aunque el cuerpo diga lo contrario", async () => {
    const f = fakeAdmin(registro({ is_sandbox: false }));
    const cuerpo = evento("SALE_APPROVED", "LNK_TEST0001", { is_sandbox: true, data: { payment_id: "P", is_sandbox: true, metadata: { reference: "LNK_TEST0001" } } });
    const { res, confirmar } = await correr(pedido(cuerpo, ""), f);
    expect(res.status).toBe(401);
    expect(confirmar).not.toHaveBeenCalled();
    expect(f.llamadas.some((l) => l.n === "webhook_registrar")).toBe(false);
  });
  it("registro de producción con firma secreta válida → 200", async () => {
    const f = fakeAdmin(registro({ is_sandbox: false }));
    const { res, confirmar } = await correr(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), SECRETO), f);
    expect(res.status).toBe(200);
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(f.llamadas.find((l) => l.n === "webhook_registrar_resultado")!.a).toMatchObject({ p_firma: "VALIDA", p_live_mode: true });
  });
  it("registro de pruebas: una firma hecha con la llave secreta NO sirve (la llave la decide el registro)", async () => {
    const f = fakeAdmin(registro({ is_sandbox: true }));
    const { res, confirmar } = await correr(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), SECRETO), f);
    expect(res.status).toBe(401);
    expect(confirmar).not.toHaveBeenCalled();
  });
  it("firma ausente, corrupta o de otro cuerpo → 401 y alerta, sin tocar la base", async () => {
    for (const req of [
      pedido(evento("SALE_APPROVED", "LNK_TEST0001"), null),
      pedido(evento("SALE_APPROVED", "LNK_TEST0001"), null, "abc"),
      pedido(evento("SALE_APPROVED", "LNK_TEST0001"), null, firmaBold("otro cuerpo", "")),
    ]) {
      const f = fakeAdmin(registro());
      const { res, confirmar } = await correr(req, f);
      expect(res.status).toBe(401);
      expect(confirmar).not.toHaveBeenCalled();
      expect(f.llamadas).toHaveLength(0);
    }
    expect(alerta).toHaveBeenCalled();
  });
  it("cobro desconocido: la firma de llave vacía se rechaza; solo una firma de producción válida se acepta (y se ignora)", async () => {
    const cuerpo = evento("SALE_APPROVED", "LNK_NOEXISTE");
    let f = fakeAdmin(registro());
    let r = await correr(pedido(cuerpo, ""), f);
    expect(r.res.status).toBe(401);
    f = fakeAdmin(registro());
    r = await correr(pedido(cuerpo, SECRETO), f);
    expect(r.res.status).toBe(200);
    expect(await r.res.json()).toMatchObject({ ignorado: "cobro-desconocido" });
    expect(r.confirmar).not.toHaveBeenCalled();
  });
  it("sin referencia en el cuerpo → solo vale con firma de producción", async () => {
    const f = fakeAdmin(registro());
    expect((await correr(pedido(evento("SALE_APPROVED", null), ""), f)).res.status).toBe(401);
  });
  it("cobro real sin BOLD_SECRET_KEY configurada → 503, nunca se acepta", async () => {
    vi.stubEnv("BOLD_SECRET_KEY", "");
    const f = fakeAdmin(registro({ is_sandbox: false }));
    const { res, confirmar } = await correr(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), ""), f);
    expect(res.status).toBe(503);
    expect(confirmar).not.toHaveBeenCalled();
  });
  it("idempotencia: el mismo evento dos veces se procesa una sola vez", async () => {
    const f = fakeAdmin(registro());
    const cuerpo = evento("SALE_APPROVED", "LNK_TEST0001", { id: "evt-fijo" });
    const a = await correr(pedido(cuerpo, ""), f);
    const b = await correr(pedido(cuerpo, ""), f);
    expect(a.confirmar).toHaveBeenCalledTimes(1);
    expect(b.confirmar).not.toHaveBeenCalled();
    expect(await b.res.json()).toMatchObject({ duplicado: true });
  });
  it("la respuesta no espera al efecto (200 inmediato) y el efecto corre después", async () => {
    const f = fakeAdmin(registro());
    let liberar!: () => void;
    const lento = vi.fn(() => new Promise<never>((r) => { liberar = () => r(undefined as never); }));
    let tarea: (() => Promise<void>) | null = null;
    const res = await procesarWebhookBold(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), ""), { admin: f.admin, confirmar: lento as never, despues: (t) => { tarea = t; } });
    expect(res.status).toBe(200);
    expect(lento).not.toHaveBeenCalled();
    expect(tarea).not.toBeNull();
    void liberar;
  });
  it("SALE_REJECTED también reconsulta a Bold (el tipo del cuerpo es solo una pista)", async () => {
    const f = fakeAdmin(registro());
    const { confirmar } = await correr(pedido(evento("SALE_REJECTED", "LNK_TEST0001"), ""), f);
    expect(confirmar).toHaveBeenCalledTimes(1);
  });
  it("VOID_APPROVED no mueve dinero: abre revisión y alerta", async () => {
    const f = fakeAdmin(registro());
    const { res, confirmar } = await correr(pedido(evento("VOID_APPROVED", "LNK_TEST0001"), ""), f);
    expect(res.status).toBe(200);
    expect(confirmar).not.toHaveBeenCalled();
    expect(f.llamadas.some((l) => l.n === "pago_revision_abrir" && l.a.p_tipo === "REEMBOLSO_EXTERNO")).toBe(true);
  });
  it("VOID_REJECTED y eventos desconocidos se registran sin efecto", async () => {
    for (const tipo of ["VOID_REJECTED", "ALGO_NUEVO"]) {
      const f = fakeAdmin(registro());
      const { res, confirmar } = await correr(pedido(evento(tipo, "LNK_TEST0001"), ""), f);
      expect(res.status).toBe(200);
      expect(confirmar).not.toHaveBeenCalled();
    }
  });
  it("fallo transitorio de Bold: el evento queda pendiente (procesado=false) para reintento y conciliación", async () => {
    const f = fakeAdmin(registro());
    const falla = vi.fn(async () => { throw new ErrorBold("BOLD_HTTP_503", 503); });
    const { res } = await correr(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), ""), f, falla as never);
    expect(res.status).toBe(200);
    expect(f.llamadas.find((l) => l.n === "webhook_registrar_resultado")!.a).toMatchObject({ p_procesado: false, p_resultado: "BOLD_HTTP_503" });
  });
  it("cuerpo no JSON → 400; cuerpo gigante → 413", async () => {
    const f = fakeAdmin(registro());
    expect((await correr(pedido("no es json", ""), f)).res.status).toBe(400);
    expect((await correr(pedido("x".repeat(70_000), ""), f)).res.status).toBe(413);
  });
  it("la base de datos caída al registrar → 500 para que Bold reintente", async () => {
    const f = fakeAdmin(registro());
    f.admin.rpc = async (n: string) => (n === "webhook_registrar" ? { data: null, error: { message: "caída" } } : { data: null, error: null });
    expect((await correr(pedido(evento("SALE_APPROVED", "LNK_TEST0001"), ""), f)).res.status).toBe(500);
  });
});

describe("una firma de pruebas válida NO activa sin reconsultar y verificar en Bold", () => {
  const respuesta = (payload: object, status = 200) => new Response(JSON.stringify({ payload }), { status });
  async function correr(fetchSim: typeof fetch, extra: Partial<RegistroBold> = {}) {
    vi.stubGlobal("fetch", vi.fn(fetchSim));
    const f = fakeAdmin(registro(extra));
    const pend: Promise<void>[] = [];
    const cuerpo = evento("SALE_APPROVED", "LNK_TEST0001", { data: { payment_id: "PAY-1", merchant_id: "M-1", metadata: { reference: "LNK_TEST0001" } } });
    const res = await procesarWebhookBold(pedido(cuerpo, ""), { admin: f.admin, despues: (t) => void pend.push(t()) });
    await Promise.all(pend);
    return { res, f, fetchMock: globalThis.fetch as unknown as ReturnType<typeof vi.fn> };
  }
  const aplicados = (l: Llamada[]) => l.filter((x) => x.n === "bold_aplicar_evento");
  it("el webhook dice SALE_APPROVED pero Bold responde que el enlace sigue ACTIVE → no se activa", async () => {
    const { res, f, fetchMock } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "ACTIVE", total: 139900, is_sandbox: true }));
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://integrations.api.bold.co/online/link/v1/LNK_TEST0001");
    expect(aplicados(f.llamadas)).toHaveLength(0);
  });
  it("Bold no responde → no se activa y el evento queda pendiente", async () => {
    const { f } = await correr(async () => { throw new Error("red"); });
    expect(aplicados(f.llamadas)).toHaveLength(0);
    expect(f.llamadas.find((l) => l.n === "webhook_registrar_resultado")!.a.p_procesado).toBe(false);
  });
  it("Bold dice PAID con monto distinto → no se activa", async () => {
    const { f } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "PAID", total: 100, is_sandbox: true, merchant_id: "M-1", transaction_id: "T" }));
    expect(aplicados(f.llamadas)).toHaveLength(0);
  });
  it("Bold dice PAID pero is_sandbox=false para un registro de pruebas → no se activa", async () => {
    const { f } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "PAID", total: 139900, is_sandbox: false, merchant_id: "M-1", transaction_id: "T" }));
    expect(aplicados(f.llamadas)).toHaveLength(0);
  });
  it("Bold sin is_sandbox → no se activa (ambiente no verificable)", async () => {
    const { f } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "PAID", total: 139900, merchant_id: "M-1", transaction_id: "T" }));
    expect(aplicados(f.llamadas)).toHaveLength(0);
  });
  it("comercio del webhook distinto al de Bold → no se activa", async () => {
    const { f } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "PAID", total: 139900, is_sandbox: true, merchant_id: "M-DISTINTO", transaction_id: "T" }));
    expect(aplicados(f.llamadas)).toHaveLength(0);
  });
  it("todo coincide (enlace, monto, moneda, ambiente, comercio, negocio) → se aplica una vez", async () => {
    const { f } = await correr(async () => respuesta({ id: "LNK_TEST0001", status: "PAID", total: 139900, currency: "COP", is_sandbox: true, merchant_id: "M-1", transaction_id: "T-9", payment_method: "PSE" }));
    expect(aplicados(f.llamadas)).toHaveLength(1);
    expect(aplicados(f.llamadas)[0].a).toMatchObject({ p_id_transaccion: "T-9", p_estado: "APROBADO" });
  });
});

describe("dos clics simultáneos sobre «Pagar con Bold»", () => {
  it("se crean dos enlaces en Bold pero solo uno se registra; ambos clics reciben el mismo enlace", async () => {
    vi.resetModules();
    const { prepararEnlaceBold } = await import("@/lib/pagos/bold/servicio");
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { n += 1; return new Response(JSON.stringify({ payload: { payment_link: `LNK_CLIC000${n}`, url: `https://checkout.bold.co/payment/LNK_CLIC000${n}` } })); }
      return new Response(JSON.stringify({ payload: { id: String(url).split("/").pop(), status: "ACTIVE", total: 139900, is_sandbox: true } }));
    }));
    let guardado: RegistroBold | null = null;
    const pagoFila = { id: PAGO, monto: 139900, estado: "PENDIENTE", pasarela: "BOLD", tipo: "SUSCRIPCION" };
    const admin: AdminBold = {
      from: (tabla: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: tabla === "pago" ? pagoFila : guardado, error: null }) }) }) }),
      rpc: async (nombre: string, a: object) => {
        if (nombre === "bold_registrar_enlace") {
          await new Promise((r) => setTimeout(r, 5));
          if (guardado) return { data: null, error: { message: "PAGO_YA_TIENE_ENLACE" } };
          const x = a as Record<string, string | boolean>;
          guardado = registro({ payment_link: String(x.p_payment_link), checkout_url: String(x.p_checkout_url), referencia: String(x.p_referencia) });
          return { data: guardado, error: null };
        }
        return { data: null, error: null };
      },
    };
    const datos = { descripcion: "Plan", urlRetorno: null };
    const [a, b] = await Promise.all([prepararEnlaceBold(PAGO, datos, admin), prepararEnlaceBold(PAGO, datos, admin)]);
    expect(a.url).toBe(b.url);
    expect(n).toBe(2); // el segundo enlace queda sin usar en Bold
    expect(guardado).not.toBeNull();
  });
});

describe("cobro con el enlace en proceso (PSE esperando al banco)", () => {
  it("se reutiliza el enlace y se avisa enProceso para no pedir otro pago", async () => {
    vi.resetModules();
    const { prepararEnlaceBold } = await import("@/lib/pagos/bold/servicio");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ payload: { id: String(url).split("/").pop(), status: "PROCESSING", total: 139900, is_sandbox: true, merchant_id: "M-1" } }))));
    const fila = registro({ estado_enlace: "PROCESSING" });
    const { admin } = fakeAdmin(fila, { pago: { id: PAGO, negocio_id: NEGOCIO, monto: 139900, estado: "PENDIENTE", pasarela: "BOLD", tipo: "SUSCRIPCION", metadata: { concepto: "PLAN" } } });
    const r = await prepararEnlaceBold(PAGO, { descripcion: "Plan", urlRetorno: null }, admin);
    expect(r.url).toBe(fila.checkout_url);
    expect(r.enProceso).toBe(true);
  });
});

describe("freno de consultas desde el navegador", () => {
  it("no se vuelve a consultar a Bold si se consultó hace menos de 3 s", () => {
    const ahora = Date.parse("2026-12-14T12:00:10Z");
    expect(consultadoRecientemente({ ultima_consulta_at: "2026-12-14T12:00:08Z" }, ahora)).toBe(true);
    expect(consultadoRecientemente({ ultima_consulta_at: "2026-12-14T12:00:06Z" }, ahora)).toBe(false);
    expect(consultadoRecientemente({ ultima_consulta_at: null }, ahora)).toBe(false);
    expect(consultadoRecientemente({ ultima_consulta_at: "basura" }, ahora)).toBe(false);
    expect(consultadoRecientemente({ ultima_consulta_at: "2026-12-14T12:00:20Z" }, ahora)).toBe(false); // reloj adelantado: no bloquea
  });
});

describe("secretos y configuración", () => {
  const archivos = (dir: string, salida: string[] = []): string[] => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n);
      if (statSync(p).isDirectory()) archivos(p, salida);
      else if (/\.(ts|tsx)$/.test(n)) salida.push(p);
    }
    return salida;
  };
  it("ninguna variable NEXT_PUBLIC de Bold y ni BOLD_ENVIRONMENT ni BOLD_API_BASE_URL", () => {
    for (const f of archivos("src")) {
      const t = readFileSync(f, "utf8");
      expect(t, f).not.toMatch(/NEXT_PUBLIC_BOLD/);
      expect(t, f).not.toMatch(/BOLD_ENVIRONMENT|BOLD_API_BASE_URL/);
    }
    expect(readFileSync(".env.example", "utf8")).not.toMatch(/^BOLD_ENVIRONMENT=|^BOLD_API_BASE_URL=|NEXT_PUBLIC_BOLD/m);
  });
  it("las llaves solo se leen en módulos de servidor (nunca en componentes de cliente)", () => {
    for (const f of archivos("src")) {
      const t = readFileSync(f, "utf8");
      if (!/BOLD_API_KEY|BOLD_SECRET_KEY/.test(t)) continue;
      expect(t, f).not.toMatch(/^\s*["']use client["']/m);
      expect(f.replaceAll("\\", "/"), f).toMatch(/src\/lib\/pagos\/bold\/|src\/app\/api\/webhooks\/bold\//);
    }
  });
  it("el código de Bold no imprime llaves ni cuerpos completos", () => {
    for (const f of archivos("src/lib/pagos/bold")) {
      const t = readFileSync(f, "utf8");
      expect(t, f).not.toMatch(/console\.(log|error|warn)\([^)]*(llave|secreta|crudo|Authorization)/i);
    }
  });
});

describe("regresión Mercado Pago intacto", () => {
  it("el webhook y las rutas de Mercado Pago no fueron modificados por la integración de Bold", () => {
    const ruta = readFileSync("src/app/api/webhooks/mercadopago/route.ts", "utf8");
    expect(ruta).toContain("procesarWebhookMercadoPago");
    expect(ruta).not.toMatch(/bold/i);
    expect(readFileSync("src/lib/pagos/webhook-mercadopago.ts", "utf8")).not.toMatch(/bold/i);
    expect(readFileSync("src/lib/pagos/mercadopago.ts", "utf8")).not.toMatch(/bold/i);
  });
  it("crearPreferenciaDePago rechaza un cobro de Bold (nunca va a Mercado Pago)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => ({
        from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: PAGO, monto: 1000, estado: "PENDIENTE", entorno: "SANDBOX", tipo: "SUSCRIPCION", metadata: { concepto: "PLAN" }, pasarela: "BOLD" } }) }) }) }),
      }),
    }));
    const { crearPreferenciaDePago } = await import("@/lib/pagos/cobro");
    await expect(crearPreferenciaDePago({ pagoId: PAGO, titulo: "x", urlRetorno: "https://x.co" })).rejects.toThrow("PAGO_DE_OTRO_PROVEEDOR");
    vi.doUnmock("@/lib/supabase/admin");
  });
});
