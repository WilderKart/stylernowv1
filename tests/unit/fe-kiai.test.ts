import { describe, expect, it } from "vitest";
import { leerConfigKiai } from "@/lib/fe/kiai/config";
import { consultarValidacion, emitirDocumento } from "@/lib/fe/kiai/cliente";
import { construirDocumento, interpretarRespuesta } from "@/lib/fe/kiai/mapeo";

const env = { KIAI_FE_ENABLED: "true", KIAI_BASE_URL: "https://kiai.mock/api/", KIAI_API_KEY: "clave-de-prueba", KIAI_ESTADOS_ACEPTADOS: "Aprobado, Aceptado", KIAI_ESTADOS_RECHAZADOS: "Rechazado" };
const cfg = leerConfigKiai(env);
const respuesta = (cuerpo: unknown, estado = 200) => async () => new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { status: estado });

describe("configuración KIAI", () => {
  it("sin variables está apagada y no llama a nadie", async () => {
    const vacia = leerConfigKiai({});
    expect(vacia.habilitado).toBe(false);
    let llamadas = 0;
    const r = await emitirDocumento(vacia, {}, (async () => { llamadas++; return new Response("{}"); }) as typeof fetch);
    expect(r).toEqual({ ok: false, tipo: "NO_CONFIGURADO" });
    expect(llamadas).toBe(0);
  });
  it("sin URL o sin clave sigue apagada aunque el interruptor esté en true", () => {
    expect(leerConfigKiai({ KIAI_FE_ENABLED: "true", KIAI_API_KEY: "x" }).habilitado).toBe(false);
    expect(leerConfigKiai({ KIAI_FE_ENABLED: "true", KIAI_BASE_URL: "https://x" }).habilitado).toBe(false);
  });
});

describe("cliente HTTP", () => {
  it("envía la clave en X-Api-Key, a la ruta documentada, sin barras dobles", async () => {
    let url = "", cab: Headers | undefined;
    const t = (async (u: string, init: RequestInit) => { url = u; cab = new Headers(init.headers); return new Response("{}"); }) as unknown as typeof fetch;
    await emitirDocumento(cfg, { a: 1 }, t);
    expect(url).toBe("https://kiai.mock/api/ConValidacionPrevia/EmitirDocumento");
    expect(cab?.get("x-api-key")).toBe("clave-de-prueba");
  });
  it("un 5xx, un 4xx, un cuerpo no JSON y un timeout se distinguen y nunca son éxito", async () => {
    expect(await emitirDocumento(cfg, {}, respuesta("boom", 502) as never)).toMatchObject({ ok: false, tipo: "HTTP_5XX" });
    expect(await emitirDocumento(cfg, {}, respuesta({ e: 1 }, 400) as never)).toMatchObject({ ok: false, tipo: "HTTP_4XX" });
    expect(await emitirDocumento(cfg, {}, respuesta("<html>", 200) as never)).toMatchObject({ ok: false, tipo: "RESPUESTA_INVALIDA" });
    const tiempo = (async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }) as unknown as typeof fetch;
    expect(await consultarValidacion(cfg, "abc", tiempo)).toMatchObject({ ok: false, tipo: "TIMEOUT" });
  });
});

describe("interpretación de la respuesta", () => {
  it("la respuesta inicial con Envio.Valido NO es aceptación de la DIAN", () => {
    expect(interpretarRespuesta({ Envio: { Valido: true }, Carga: { DoceId: "d1" } }, cfg).estado).toBe("EN_VALIDACION");
  });
  it("con CUFE pero sin estado aceptado configurado sigue en validación", () => {
    expect(interpretarRespuesta({ Control: { CufeCude: "ABC123456789" }, Validaciones: { Estado: "Procesando" } }, cfg).estado).toBe("EN_VALIDACION");
    expect(interpretarRespuesta({ Control: { CufeCude: "ABC123456789" }, Validaciones: { Estado: "Aprobado" } }, leerConfigKiai({})).estado).toBe("EN_VALIDACION");
  });
  it("aceptada exige CUFE y estado aceptado", () => {
    expect(interpretarRespuesta({ Control: { CufeCude: "ABC123456789" }, Validaciones: { Estado: "aprobado" } }, cfg)).toMatchObject({ estado: "ACEPTADA", cufe: "ABC123456789" });
    expect(interpretarRespuesta({ Validaciones: { Estado: "Aprobado" } }, cfg).estado).toBe("EN_VALIDACION");
  });
  it("rechazada por estado o por envío inválido, con motivo", () => {
    expect(interpretarRespuesta({ Validaciones: { Estado: "Rechazado", Detalle: "NIT inválido" } }, cfg)).toMatchObject({ estado: "RECHAZADA", motivo: "NIT inválido" });
    expect(interpretarRespuesta({ Envio: { Valido: false, Mensaje: "Estructura" } }, cfg).estado).toBe("RECHAZADA");
  });
});

describe("construcción del documento", () => {
  const doc = { id: "doc-1", clave_idempotencia: "k-1", prefijo: "SETP", consecutivo: 990000000, comprador: { numero: "1020304050" }, lineas: [{ codigo: "SRV-1", descripcion: "Corte", cantidad: 1, precio: 50000 }],
    totales: { total: 50000 }, medios_pago: [{ medio: "EFECTIVO", monto: 50000 }], propina: 3000, created_at: "2026-12-18T10:00:00Z" };
  const perfil = { nit: "900111222", dv: "3", kiai_suscriptor_id: "s-1", kiai_sede_id: "sede-1", prefijo: "SETP" };
  it("usa el suscriptor y la sede de la barbería, la clave de idempotencia y no incluye la propina como ingreso", () => {
    const c = construirDocumento(doc, perfil);
    expect(c.Solicitud).toMatchObject({ Suscriptor: "s-1", SedeId: "sede-1", ClaveIdempotencia: "k-1", Nonce: "doc-1" });
    expect(JSON.stringify(c)).not.toContain("3000");
    expect(JSON.stringify(c)).not.toContain("902127652");
  });
  it("sin suscriptor KIAI o sin consecutivo no se arma", () => {
    expect(() => construirDocumento(doc, { ...perfil, kiai_suscriptor_id: null })).toThrow("PERFIL_SIN_SUSCRIPTOR_KIAI");
    expect(() => construirDocumento({ ...doc, consecutivo: null }, perfil)).toThrow("DOCUMENTO_SIN_CONSECUTIVO");
  });
});
