import { nivelCuenta } from "@/components/pagos/cuenta-regresiva";
import { guardarPreferencias, leerPreferencias, pagosNuevos, PREFERENCIAS_APAGADAS, type Almacen } from "@/lib/pagos-directos/preferencias-alertas";
import { describe, expect, it } from "vitest";

function memoria(): Almacen & { d: Map<string, string> } {
  const d = new Map<string, string>();
  return { d, getItem: (k) => d.get(k) ?? null, setItem: (k, v) => void d.set(k, v) };
}

describe("preferencias de avisos de pagos", () => {
  it("todo apagado por defecto", () => {
    expect(leerPreferencias(memoria(), "u1")).toEqual(PREFERENCIAS_APAGADAS);
    expect(leerPreferencias(null, "u1")).toEqual(PREFERENCIAS_APAGADAS);
  });
  it("se guardan por usuario y no se mezclan", () => {
    const m = memoria();
    guardarPreferencias(m, "u1", { sonido: true, vibracion: false });
    expect(leerPreferencias(m, "u1")).toEqual({ sonido: true, vibracion: false });
    expect(leerPreferencias(m, "u2")).toEqual(PREFERENCIAS_APAGADAS);
  });
  it("datos corruptos o de otro tipo caen en apagado", () => {
    const m = memoria();
    m.setItem("sn_alertas_pagos:v1:u1", "{no es json");
    expect(leerPreferencias(m, "u1")).toEqual(PREFERENCIAS_APAGADAS);
    m.setItem("sn_alertas_pagos:v1:u1", JSON.stringify({ sonido: "si", vibracion: 1 }));
    expect(leerPreferencias(m, "u1")).toEqual(PREFERENCIAS_APAGADAS);
  });
  it("detecta solo los pagos nuevos", () => {
    expect(pagosNuevos(new Set(["a", "b"]), ["a", "b", "c"])).toEqual(["c"]);
    expect(pagosNuevos(new Set(["a"]), ["a"])).toEqual([]);
  });
});

describe("niveles de la cuenta regresiva por variante", () => {
  it("cliente (10 min): alerta < 2 min, advertencia < 4 min", () => {
    expect(nivelCuenta("cliente", 300)).toBe("normal");
    expect(nivelCuenta("cliente", 200)).toBe("advertencia");
    expect(nivelCuenta("cliente", 60)).toBe("alerta");
  });
  it("barbería (60 min): alerta < 5 min, advertencia < 15 min", () => {
    expect(nivelCuenta("barberia", 3000)).toBe("normal");
    expect(nivelCuenta("barberia", 600)).toBe("advertencia");
    expect(nivelCuenta("barberia", 120)).toBe("alerta");
  });
});
