import { vi as vitest } from "vitest";
vitest.mock("server-only", () => ({}));
import { afterEach, describe, expect, it, vi } from "vitest";
import { consultarPorReferencia, consultarTransaccion, entornoDeLlavePublica, entornoPermitido, probarCredenciales } from "@/lib/pagos/wompi/cliente";

afterEach(() => vi.unstubAllGlobals());
const respuesta = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("Wompi · ambientes y llaves", () => {
  it("el ambiente sale del prefijo de la llave pública", () => {
    expect(entornoDeLlavePublica("pub_test_abc123")).toBe("SANDBOX");
    expect(entornoDeLlavePublica("pub_prod_abc123")).toBe("PRODUCCION");
    expect(entornoDeLlavePublica("prv_test_abc")).toBeNull();
    expect(entornoDeLlavePublica("pub_test_")).toBeNull();
  });
  it("el despliegue de producción solo acepta llaves de producción", () => {
    expect(entornoPermitido("SANDBOX", "n1", { VERCEL_ENV: "production" })).toBe(false);
    expect(entornoPermitido("PRODUCCION", "n1", { VERCEL_ENV: "production" })).toBe(true);
    expect(entornoPermitido("SANDBOX", "n1", { VERCEL_ENV: "preview" })).toBe(true);
    expect(entornoPermitido("SANDBOX", "n1", {})).toBe(true);
    // Excepción de ensayo: solo los negocios listados.
    expect(entornoPermitido("SANDBOX", "N1", { VERCEL_ENV: "production", WOMPI_SANDBOX_NEGOCIOS: "n1, n2" })).toBe(true);
    expect(entornoPermitido("SANDBOX", "n3", { VERCEL_ENV: "production", WOMPI_SANDBOX_NEGOCIOS: "n1, n2" })).toBe(false);
    expect(entornoPermitido("SANDBOX", null, { VERCEL_ENV: "production", WOMPI_SANDBOX_NEGOCIOS: "n1" })).toBe(false);
    expect(entornoPermitido("SANDBOX", "n1", { VERCEL_ENV: "production", WOMPI_SANDBOX_NEGOCIOS: "" })).toBe(false);
  });
});

describe("Wompi · probar conexión", () => {
  it("rechaza llaves de distinto ambiente sin llamar a Wompi", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const r = await probarCredenciales("pub_test_abc", "prv_prod_abc");
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("válida: el comercio existe y la consulta por referencia con la llave privada responde 200", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(200, { data: { name: "Barbería X" } })).mockResolvedValueOnce(respuesta(200, { data: [] })));
    expect(await probarCredenciales("pub_test_abc", "prv_test_abc")).toEqual({ ok: true, mensaje: "Conexión válida con Barbería X." });
  });
  it("falla si Wompi no reconoce la llave pública o rechaza la privada", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(404, {})));
    expect((await probarCredenciales("pub_test_abc", "prv_test_abc")).ok).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(200, { data: { name: "X" } })).mockResolvedValueOnce(respuesta(401, {})));
    expect((await probarCredenciales("pub_test_abc", "prv_test_abc")).ok).toBe(false);
  });
  it("falla de forma controlada si Wompi no responde", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("red")));
    expect((await probarCredenciales("pub_test_abc", "prv_test_abc")).ok).toBe(false);
  });
});

describe("Wompi · consulta por referencia", () => {
  it("devuelve la transacción de esa referencia y null si aún no hay", async () => {
    const tx = { id: "tx-9", reference: "SN-abc-1", status: "APPROVED", amount_in_cents: 100, currency: "COP" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(200, { data: [tx] })));
    expect((await consultarPorReferencia("SANDBOX", "prv_test_x", "SN-abc-1"))?.id).toBe("tx-9");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(200, { data: [] })));
    expect(await consultarPorReferencia("SANDBOX", "prv_test_x", "SN-abc-1")).toBeNull();
  });
  it("una llave privada inválida (401) lanza; no se confunde con «sin transacción»", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(respuesta(401, {})));
    await expect(consultarPorReferencia("SANDBOX", "prv_test_mala", "SN-abc-1")).rejects.toThrow("WOMPI_LLAVE_PRIVADA_RECHAZADA");
  });
});

describe("Wompi · consulta de transacción", () => {
  it("usa la llave privada como Bearer y devuelve la transacción", async () => {
    const f = vi.fn().mockResolvedValue(respuesta(200, { data: { id: "tx-123", reference: "SN-1", status: "APPROVED", amount_in_cents: 100, currency: "COP" } }));
    vi.stubGlobal("fetch", f);
    const tx = await consultarTransaccion("SANDBOX", "prv_test_k", "tx-123");
    expect(tx.status).toBe("APPROVED");
    expect((f.mock.calls[0][1] as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer prv_test_k");
    expect(String(f.mock.calls[0][0])).toBe("https://sandbox.wompi.co/v1/transactions/tx-123");
  });
  it("rechaza ids con caracteres raros (no se arma una ruta con datos del navegador)", async () => {
    await expect(consultarTransaccion("SANDBOX", "k", "../merchants/x")).rejects.toThrow("TRANSACCION_INVALIDA");
  });
  it("distingue llave rechazada de transacción inexistente", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respuesta(401, {})));
    await expect(consultarTransaccion("PRODUCCION", "k", "abc")).rejects.toThrow("WOMPI_LLAVE_PRIVADA_RECHAZADA");
  });
});
