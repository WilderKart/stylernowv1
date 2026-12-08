import { describe, expect, it } from "vitest";
import { cargar, exigirDestinoLocal, percentil, resumir } from "../tools/carga-local.mjs";

describe("carga-local", () => {
  it("solo acepta destinos locales", () => {
    expect(() => exigirDestinoLocal("http://127.0.0.1:3100")).not.toThrow();
    expect(() => exigirDestinoLocal("http://localhost:3000")).not.toThrow();
    expect(() => exigirDestinoLocal("https://stylernow.com")).toThrow(/DESTINO_NO_LOCAL/);
    expect(() => exigirDestinoLocal("https://wxokamgnrpyhobkqjylm.supabase.co")).toThrow(/DESTINO_NO_LOCAL/);
    expect(() => exigirDestinoLocal("no es url")).toThrow(/URL_INVALIDA/);
  });

  it("calcula percentiles por rango más cercano", () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentil(v, 50)).toBe(50);
    expect(percentil(v, 95)).toBe(95);
    expect(percentil(v, 99)).toBe(99);
    expect(percentil([], 50)).toBeNull();
  });

  it("resume errores y estados", () => {
    const r = resumir(
      [
        { ms: 10, estado: 200, ok: true },
        { ms: 30, estado: 500, ok: false },
        { ms: 20, estado: "TIMEOUT", ok: false },
        { ms: 40, estado: 200, ok: true },
      ],
      2,
    );
    expect(r.peticiones).toBe(4);
    expect(r.errores).toBe(2);
    expect(r.tasa_error).toBe(50);
    expect(r.por_segundo).toBe(2);
    expect(r.max_ms).toBe(40);
    expect(r.por_estado).toEqual({ 200: 2, 500: 1, TIMEOUT: 1 });
  });

  it("rechaza rutas que no son relativas al destino (p. ej. convertidas por Git Bash o con otro host)", async () => {
    await expect(cargar({ url: "http://127.0.0.1:1", rutas: ["C:/Program Files/Git/"], concurrencia: 1, segundos: 0 })).rejects.toThrow(/RUTA_INVALIDA/);
    await expect(cargar({ url: "http://127.0.0.1:1", rutas: ["//stylernow.com/"], concurrencia: 1, segundos: 0 })).rejects.toThrow(/RUTA_INVALIDA/);
  });
});
