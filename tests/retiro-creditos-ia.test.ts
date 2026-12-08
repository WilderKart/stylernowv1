import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const pago = { id: "p1", monto: 25000, estado: "PENDIENTE", entorno: null, tipo: "PAQUETE_CREDITOS_IA" };
const crearPreferencia = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: pago }) }) }) }) }),
}));
vi.mock("@/lib/pagos/mercadopago", () => ({ crearPreferencia }));

describe("venta de créditos de IA retirada", () => {
  it("el único punto de cobro rechaza un pago de créditos de IA sin llamar a la pasarela", async () => {
    const { crearPreferenciaDePago } = await import("@/lib/pagos/cobro");
    await expect(crearPreferenciaDePago({ pagoId: "p1", titulo: "x", urlRetorno: "https://x.test" })).rejects.toThrow("créditos de IA no está disponible");
    expect(crearPreferencia).not.toHaveBeenCalled();
  });

  it("no queda ninguna Server Action ni pantalla que inicie la compra o edite paquetes", () => {
    const archivos = ["panel/ia/actions.ts", "panel/ia/page.tsx", "panel/ia/vista-ai-workspace.tsx", "admin/ai/actions.ts", "admin/ai/page.tsx", "admin/ai/vista-ai-center.tsx"];
    for (const a of archivos) {
      const codigo = readFileSync(`src/app/${a}`, "utf8");
      expect(codigo, a).not.toMatch(/comprarPaqueteIa|comprar_paquete_creditos_ia|actualizarPaqueteIa|actualizar_paquete_creditos_ia|ai_paquete_creditos|Comprar créditos|Paquetes de recarga/);
    }
  });
});
