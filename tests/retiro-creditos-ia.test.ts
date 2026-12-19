import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("venta de créditos de IA retirada", () => {
  it("no queda ninguna Server Action ni pantalla que inicie la compra o edite paquetes", () => {
    const archivos = ["panel/ia/actions.ts", "panel/ia/page.tsx", "panel/ia/vista-ai-workspace.tsx", "admin/ai/actions.ts", "admin/ai/page.tsx", "admin/ai/vista-ai-center.tsx"];
    for (const a of archivos) {
      const codigo = readFileSync(`src/app/${a}`, "utf8");
      expect(codigo, a).not.toMatch(/comprarPaqueteIa|comprar_paquete_creditos_ia|actualizarPaqueteIa|actualizar_paquete_creditos_ia|ai_paquete_creditos|Comprar créditos|Paquetes de recarga/);
    }
  });
});
