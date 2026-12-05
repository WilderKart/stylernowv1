import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hoyBogota, hoyISO } from "../src/lib/formato";

/** Bogotá es UTC-5 todo el año: el día cambia a las 05:00 UTC, no a las 00:00 UTC. */
describe("hoyBogota", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ["2026-12-02T23:59:59Z", "2026-12-02"], // 6:59 p. m.
    ["2026-12-03T00:00:00Z", "2026-12-02"], // 7:00 p. m.: en UTC ya es el día siguiente
    ["2026-12-03T04:59:59Z", "2026-12-02"], // 11:59:59 p. m.
    ["2026-12-03T05:00:00Z", "2026-12-03"], // medianoche en Bogotá
    ["2027-01-01T03:00:00Z", "2026-12-31"], // cambio de año
    ["2028-03-01T04:00:00Z", "2028-02-29"], // año bisiesto
    ["2026-07-01T04:00:00Z", "2026-06-30"], // cambio de mes, sin horario de verano
  ])("%s → %s", (instante, esperado) => {
    expect(hoyBogota(new Date(instante))).toBe(esperado);
  });

  it("sin argumento usa el reloj actual y coincide con hoyISO()", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T01:30:00Z"));
    expect(hoyBogota()).toBe("2026-12-02");
    expect(hoyISO()).toBe("2026-12-02");
  });

  it.each(["src/app/panel/promociones/vista-promociones.tsx", "src/app/panel/sedes/[id]/page.tsx", "src/app/panel/sedes/[id]/detalle-sede.tsx"])(
    "%s ya no calcula «hoy» en UTC",
    (ruta) => {
      const codigo = readFileSync(ruta, "utf8");
      expect(codigo).toContain("hoyBogota()");
      expect(codigo).not.toContain("new Date().toISOString().slice(0, 10)");
    },
  );
});
