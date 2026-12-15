import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const insertados: Record<string, unknown>[] = [];
const apagado = vi.fn();
let nuevos = 0;
let legado: Record<string, unknown> | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      if (t === "negocio_medio_pago") {
        return {
          select: () => ({ eq: async () => ({ count: nuevos }) }),
          insert: async (fila: Record<string, unknown>) => {
            insertados.push(fila);
            return { error: null };
          },
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: legado }) }) }),
        update: (v: unknown) => ({ eq: async () => { apagado(v); return { error: null }; } }),
      };
    },
  }),
}));

import { importarMediosHeredados } from "@/lib/pagos-directos/medios-servidor";

describe("importación de medios del modelo anterior", () => {
  beforeEach(() => {
    process.env.PAGOS_CIFRADO_CLAVE = randomBytes(32).toString("base64");
    insertados.length = 0;
    apagado.mockClear();
    nuevos = 0;
    legado = { activo: true, nequi: "300 123 4567", daviplata: null, llave_breb: "@barberia", link_pago: null, qr_path: null, instrucciones: null };
  });
  it("copia cifrado y apaga el interruptor antiguo", async () => {
    expect(await importarMediosHeredados("n1")).toBe(2);
    expect(insertados.map((f) => f.tipo)).toEqual(["NEQUI", "LLAVE"]);
    expect(String(insertados[0].identificador_cifrado)).toMatch(/^v1\./);
    expect(JSON.stringify(insertados)).not.toContain("3001234567");
    expect(apagado).toHaveBeenCalledWith({ activo: false });
  });
  it("no hace nada si ya hay medios nuevos o el antiguo está apagado", async () => {
    nuevos = 1;
    expect(await importarMediosHeredados("n1")).toBe(0);
    nuevos = 0;
    legado = { ...legado!, activo: false };
    expect(await importarMediosHeredados("n1")).toBe(0);
    expect(insertados).toHaveLength(0);
  });
  it("no apaga el interruptor antiguo si ningún medio se pudo copiar", async () => {
    legado = { ...legado!, nequi: "123", llave_breb: "!" };
    expect(await importarMediosHeredados("n1")).toBe(0);
    expect(apagado).not.toHaveBeenCalled();
  });
});
