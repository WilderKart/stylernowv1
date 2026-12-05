/** Caminos que registran dinero devuelto y el punto de entrada del worker. Solo se simulan base y pasarela. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { rpc, obtener, rpcFiscal } = vi.hoisted(() => ({
  rpc: vi.fn(),
  obtener: vi.fn(),
  rpcFiscal: vi.fn<(...a: unknown[]) => Promise<string>>(async () => "secreto-de-despacho-de-prueba"),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (n: string, a: unknown) => rpc(n, a),
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: [] }), eq: () => ({ limit: async () => ({ data: [{ id: "a" }] }) }), maybeSingle: async () => ({ data: null }) }) }), insert: async () => ({ error: null }) }),
  }),
}));
vi.mock("@/lib/pagos/mercadopago", () => ({ buscarPagoPorReferencia: vi.fn(), obtenerPago: (...a: unknown[]) => obtener(...a) }));
vi.mock("@/lib/pagos/conexiones", () => ({ conexionesDeCuenta: vi.fn(), cuentaDePago: vi.fn(async () => ({ token: undefined, conexionId: null })), cuentaVendedorDeConexion: vi.fn(), tokenDeConexion: vi.fn() }));
vi.mock("@/lib/pagos/entorno", () => ({ entornoPagos: () => "SANDBOX", liveModeCoincide: () => true }));
vi.mock("@/lib/pagos/reembolsos", () => ({ procesarReembolsosSinFallar: vi.fn() }));
vi.mock("@/lib/observabilidad/alertas", () => ({ enviarAlertaOperativa: vi.fn() }));
vi.mock("@/lib/facturacion/repositorio", () => ({ rpcFiscal: (...a: unknown[]) => rpcFiscal(...a) }));
vi.mock("@/lib/facturacion/ejecutar", () => ({ ejecutarFacturacion: vi.fn(async () => ({ activa: false })) }));

import { POST } from "@/app/api/facturacion/procesar/route";
import { reconciliarReintegros } from "@/lib/pagos/sincronizar";

const ID = "3b241101-e2bb-4255-8caf-4136c566a962";

describe("reintegros leídos de la pasarela", () => {
  beforeEach(() => {
    rpc.mockReset().mockImplementation(async (n: string) =>
      n === "fiscal_reintegros_por_revisar" ? { data: [{ cobro_id: ID, transaccion: "555" }], error: null } : n === "aplicar_evento_pago" ? { data: { procesado: false }, error: null } : { data: null, error: null },
    );
  });
  it("traduce cada estado sin dar por devuelto lo que no lo está", async () => {
    obtener.mockResolvedValue({
      id: "555", estado: "APROBADO", estadoCrudo: "approved", monto: 100, referenciaExterna: ID, collectorId: "1", liveMode: false,
      reembolsos: ["approved", "rejected", "cancelled", "in_process", "raro"].map((estado, i) => ({ id: `r${i}`, monto: 1, estado })),
    });
    expect(await reconciliarReintegros()).toEqual({ revisados: 1, fallidos: 0 });
    const estados = rpc.mock.calls.filter(([n]) => n === "fiscal_registrar_reembolso").slice(0, 5).map(([, a]) => (a as { p_estado: string }).p_estado);
    expect(estados).toEqual(["CONFIRMADO", "RECHAZADO", "RECHAZADO", "SOLICITADO", "INCIERTO"]);
  });
  it("una transacción de otra referencia no se aplica", async () => {
    obtener.mockResolvedValue({ id: "555", estado: "APROBADO", estadoCrudo: "approved", monto: 100, referenciaExterna: "otra", reembolsos: [] });
    expect(await reconciliarReintegros()).toEqual({ revisados: 1, fallidos: 1 });
    expect(rpc.mock.calls.some(([n]) => n === "aplicar_evento_pago")).toBe(false);
  });
});

describe("despertador del worker", () => {
  const pedir = (auth?: string) => POST(new Request("https://x/api/facturacion/procesar", { method: "POST", headers: auth ? { authorization: auth } : {} }) as never);
  it("rechaza sin autorización y no consulta la base en cada intento", async () => {
    expect((await pedir()).status).toBe(401);
    expect((await pedir("Bearer no-es")).status).toBe(401);
    expect((await pedir("Bearer tampoco")).status).toBe(401);
    expect(rpcFiscal).toHaveBeenCalledTimes(1);
    expect((await pedir("Bearer secreto-de-despacho-de-prueba")).status).toBe(200);
  });
});
