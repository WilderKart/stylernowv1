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
    expect(funcionDeCobro("SENA", null)).toBe("COBRO_RESERVAS_MERCADOPAGO");
    expect(funcionDeCobro("SALDO", null)).toBe("COBRO_RESERVAS_MERCADOPAGO");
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
    ["SENA", undefined],
    ["SALDO", undefined],
    ["SUSCRIPCION", "MI_MARCA"],
    ["SUSCRIPCION", "STAFF_EXTRA"],
    ["SUSCRIPCION", "SEDE_EXTRA"],
    ["SUSCRIPCION", "ADS_RECARGA"],
  ])("rechaza crear el cobro %s/%s sin llegar a Mercado Pago", async (tipo, concepto) => {
    pagoActual.valor = pago(tipo, concepto);
    await expect(crearPreferenciaDePago(DATOS)).rejects.toBeInstanceOf(CobroNoDisponible);
    expect(crearPreferencia).not.toHaveBeenCalled();
  });

  it("permite el cobro del plan (no está fuera de alcance)", async () => {
    pagoActual.valor = pago("SUSCRIPCION", "PLAN");
    await expect(crearPreferenciaDePago(DATOS)).resolves.toMatchObject({ id: "pref-1" });
    expect(crearPreferencia).toHaveBeenCalledTimes(1);
  });

  it("se puede reactivar por variable de entorno", async () => {
    vi.stubEnv("STYLERNOW_FUNCIONES_HABILITADAS", "COBRO_RESERVAS_MERCADOPAGO");
    pagoActual.valor = pago("SENA");
    await expect(crearPreferenciaDePago(DATOS)).resolves.toMatchObject({ id: "pref-1" });
  });
});

describe("recordatorios por correo/push (punto 8)", () => {
  it("quedan retenidos por defecto y se liberan solo con RECORDATORIOS", async () => {
    const { recordatorioRetenido } = await import("@/lib/alcance/fuera-de-alcance");
    const apagado = {} as NodeJS.ProcessEnv;
    const encendido = { STYLERNOW_FUNCIONES_HABILITADAS: "RECORDATORIOS" } as unknown as NodeJS.ProcessEnv;
    expect(recordatorioRetenido("RESERVA_RECORDATORIO", apagado)).toBe(true);
    expect(recordatorioRetenido("SUSCRIPCION_PRUEBA_POR_TERMINAR", apagado)).toBe(true);
    expect(recordatorioRetenido("RESERVA_RECORDATORIO", encendido)).toBe(false);
    // Las notificaciones transaccionales (confirmación, cancelación, pago) no se tocan.
    expect(recordatorioRetenido("RESERVA_CONFIRMADA", apagado)).toBe(false);
    expect(recordatorioRetenido("NEGOCIO_PAGO_DIRECTO_REPORTADO", apagado)).toBe(false);
  });
});
