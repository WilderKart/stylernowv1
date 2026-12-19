import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));


import { exigirFuncion, funcionDeCobro, funcionHabilitada, FuncionNoDisponible } from "@/lib/alcance/fuera-de-alcance";
import { CobroNoDisponible, iniciarCobroPlataforma } from "@/lib/pagos/cobro-plataforma";

const DATOS = { pagoId: "p1", titulo: "x", urlRetorno: "https://stylernow.com/x" };
beforeEach(() => {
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

describe("funciones fuera de alcance · cobro de plataforma", () => {
  it("el cobro de plataforma (solo Bold) falla con un mensaje claro y no abre otra pasarela", async () => {
    await expect(iniciarCobroPlataforma(DATOS)).rejects.toBeInstanceOf(CobroNoDisponible);
  });
});
