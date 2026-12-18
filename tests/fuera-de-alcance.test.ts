import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { pagoActual, crearPreferencia } = vi.hoisted(() => ({
  pagoActual: { valor: null as Record<string, unknown> | null },
  crearPreferencia: vi.fn(async () => ({ id: "pref-1", url: "https://mp.example/checkout" })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: pagoActual.valor }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: true }),
  }),
}));
vi.mock("@/lib/pagos/conexiones", () => ({
  ConexionNoDisponible: class extends Error {},
  cuentaDePago: async () => ({ token: "token-prueba", conexionId: null }),
}));
vi.mock("@/lib/pagos/entorno", () => ({ entornoPagos: () => "sandbox", tiposExcluidosCobroNegocio: () => [] }));
vi.mock("@/lib/pagos/mercadopago", () => ({ crearPreferencia }));

import { exigirFuncion, funcionDeCobro, funcionHabilitada, FuncionNoDisponible } from "@/lib/alcance/fuera-de-alcance";
import { CobroNoDisponible, crearPreferenciaDePago } from "@/lib/pagos/cobro";

const DATOS = { pagoId: "p1", titulo: "x", urlRetorno: "https://stylernow.com/x" };
const pago = (tipo: string, concepto?: string) => ({
  id: "p1",
  monto: 10000,
  estado: "PENDIENTE",
  entorno: "sandbox",
  tipo,
  metadata: concepto ? { concepto } : {},
});

beforeEach(() => {
  crearPreferencia.mockClear();
  vi.unstubAllEnvs();
  vi.stubEnv("STYLERNOW_FUNCIONES_HABILITADAS", "");
});

describe("funciones fuera de alcance · reglas", () => {
  it("todo queda apagado por defecto y se reactiva solo por lista explícita", () => {
    expect(funcionHabilitada("PUBLICIDAD", {} as NodeJS.ProcessEnv)).toBe(false);
    const env = { STYLERNOW_FUNCIONES_HABILITADAS: " publicidad , ADICIONALES" } as unknown as NodeJS.ProcessEnv;
    expect(funcionHabilitada("PUBLICIDAD", env)).toBe(true);
    expect(funcionHabilitada("ADICIONALES", env)).toBe(true);
    expect(funcionHabilitada("COMISION_RESERVAS", env)).toBe(false);
    expect(() => exigirFuncion("WHATSAPP_LOTES", {} as NodeJS.ProcessEnv)).toThrow(FuncionNoDisponible);
  });

  it("clasifica cada cobro por tipo y concepto", () => {
    expect(funcionDeCobro("SENA", null)).toBeNull();
    expect(funcionDeCobro("SALDO", null)).toBeNull();
    expect(funcionDeCobro("SUSCRIPCION", "MI_MARCA")).toBe("ADICIONALES");
    expect(funcionDeCobro("SUSCRIPCION", "STAFF_EXTRA")).toBe("ADICIONALES");
    expect(funcionDeCobro("SUSCRIPCION", "SEDE_EXTRA")).toBe("ADICIONALES");
    expect(funcionDeCobro("SUSCRIPCION", "ADS_RECARGA")).toBe("PUBLICIDAD");
    expect(funcionDeCobro("SUSCRIPCION", "PLAN")).toBeNull();
    expect(funcionDeCobro("SUSCRIPCION", "UPGRADE")).toBeNull();
    expect(funcionDeCobro("GIFT_CARD", null)).toBeNull();
  });
});

describe("funciones fuera de alcance · único punto de cobro (servidor)", () => {
  it.each([
    ["SUSCRIPCION", "PLAN"],
    ["SUSCRIPCION", "MI_MARCA"],
    ["SUSCRIPCION", "STAFF_EXTRA"],
    ["SUSCRIPCION", "SEDE_EXTRA"],
    ["SUSCRIPCION", "ADS_RECARGA"],
  ])("rechaza crear el cobro %s/%s sin llegar a Mercado Pago", async (tipo, concepto) => {
    pagoActual.valor = pago(tipo, concepto);
    await expect(crearPreferenciaDePago(DATOS)).rejects.toBeInstanceOf(CobroNoDisponible);
    expect(crearPreferencia).not.toHaveBeenCalled();
  });

  it.each([["SENA"], ["SALDO"], ["GIFT_CARD"], ["MEMBRESIA"]])("el cobro de barbería %s sí llega a Mercado Pago (cuenta de la barbería)", async (tipo) => {
    pagoActual.valor = pago(tipo, undefined);
    await expect(crearPreferenciaDePago(DATOS)).resolves.toBeDefined();
    expect(crearPreferencia).toHaveBeenCalled();
  });
});
