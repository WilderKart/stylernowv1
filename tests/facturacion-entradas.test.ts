/** Caminos que registran dinero devuelto y el punto de entrada del worker. Solo se simulan base y pasarela. */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { rpc, rpcFiscal } = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcFiscal: vi.fn<(...a: unknown[]) => Promise<string>>(async () => "secreto-de-despacho-de-prueba"),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (n: string, a: unknown) => rpc(n, a),
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: [] }), eq: () => ({ limit: async () => ({ data: [{ id: "a" }] }) }), maybeSingle: async () => ({ data: null }) }) }), insert: async () => ({ error: null }) }),
  }),
}));
vi.mock("@/lib/observabilidad/alertas", () => ({ enviarAlertaOperativa: vi.fn() }));
vi.mock("@/lib/facturacion/repositorio", () => ({ rpcFiscal: (...a: unknown[]) => rpcFiscal(...a) }));
vi.mock("@/lib/facturacion/ejecutar", () => ({ ejecutarFacturacion: vi.fn(async () => ({ activa: false })) }));

import { POST } from "@/app/api/facturacion/procesar/route";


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
