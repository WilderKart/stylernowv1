import { FILAS, formatoCuenta, pasoCircular, posicionInicial, recentrar, siguientePosicion } from "@/lib/pagos-directos/odometro";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("odómetro: giro circular", () => {
  it("0→9 y 9→0 mueven UNA sola posición", () => {
    expect(pasoCircular(0, 9)).toBe(-1);
    expect(pasoCircular(9, 0)).toBe(1);
  });
  it("cuenta regresiva normal: 5→4 es un paso hacia atrás", () => {
    expect(pasoCircular(5, 4)).toBe(-1);
    expect(pasoCircular(3, 3)).toBe(0);
  });
  it("nunca recorre más de 5 posiciones", () => {
    for (let a = 0; a < 10; a++) for (let b = 0; b < 10; b++) expect(Math.abs(pasoCircular(a, b))).toBeLessThanOrEqual(5);
  });
  it("de 10:00 a 00:00 cada segundo mueve cada columna a lo sumo una posición y el dígito visible siempre es el correcto", () => {
    const columnas = [posicionInicial(1), posicionInicial(0), posicionInicial(0), posicionInicial(0)]; // 10:00
    for (let s = 600; s >= 0; s--) {
      const texto = formatoCuenta(s).replace(":", "");
      texto.split("").forEach((c, i) => {
        const antes = columnas[i];
        const r = siguientePosicion(antes, Number(c));
        // Salvo el rebase de los «segundos-decenas» (0→5 al pasar de :00 a :59, que es un salto real de 5 dígitos), un paso es de una posición.
        const saltoReal = antes % 10 === 0 && Number(c) === 5;
        expect(Math.abs(r.pos - antes) <= 1 || saltoReal).toBe(true);
        columnas[i] = r.animar ? recentrar(r.pos) : r.pos; // tras la animación se re-centra
        expect(columnas[i] % 10).toBe(Number(c));
        expect(columnas[i]).toBeGreaterThanOrEqual(0);
        expect(columnas[i]).toBeLessThan(FILAS);
      });
    }
  });
  it("si un salto grande saliera de la columna, vuelve al ciclo del medio sin animar", () => {
    const r = siguientePosicion(0, 9);
    expect(r.pos % 10).toBe(9);
    expect(r.pos).toBeGreaterThanOrEqual(0);
  });
});

describe("formato de la cuenta regresiva", () => {
  it("MM:SS hasta 99 min y H:MM:SS para plazos largos", () => {
    expect(formatoCuenta(600)).toBe("10:00");
    expect(formatoCuenta(3600)).toBe("60:00");
    expect(formatoCuenta(59)).toBe("00:59");
    expect(formatoCuenta(6000)).toBe("1:40:00");
    expect(formatoCuenta(86400)).toBe("24:00:00");
    expect(formatoCuenta(-5)).toBe("00:00");
  });
});

describe("odómetro: CSS y componente", () => {
  const css = readFileSync("src/components/pagos/odometro.module.css", "utf8");
  const tsx = readFileSync("src/components/pagos/odometro.tsx", "utf8");
  it("respeta prefers-reduced-motion", () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
  it("el desplazamiento usa alto × posición (no el porcentaje erróneo)", () => {
    expect(css).toMatch(/translateY\(calc\(var\(--alto\) \* var\(--pos\) \* -1\)\)/);
    expect(css).not.toMatch(/\* 10%/);
  });
  it("sin línea de corte estática del flip anterior ni botones de pausa/reinicio", () => {
    expect(css).not.toMatch(/\.corte/);
    expect(tsx).not.toMatch(/pausa|reiniciar|pomodoro|FocusTimer/i);
  });
});
