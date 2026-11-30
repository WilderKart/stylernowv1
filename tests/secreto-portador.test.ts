import { describe, expect, it } from "vitest";
import { portadorCoincide } from "@/lib/seguridad/secreto-portador";

describe("portadorCoincide (cron y rutas internas)", () => {
  it("acepta Bearer con el secreto exacto", () => {
    expect(portadorCoincide("Bearer abc123", "abc123")).toBe(true);
    expect(portadorCoincide("Bearer abc123", " abc123\n")).toBe(true);
  });
  it("rechaza secreto distinto, de otra longitud o sin esquema Bearer", () => {
    expect(portadorCoincide("Bearer abc124", "abc123")).toBe(false);
    expect(portadorCoincide("Bearer abc1234", "abc123")).toBe(false);
    expect(portadorCoincide("abc123", "abc123")).toBe(false);
    expect(portadorCoincide("bearer abc123", "abc123")).toBe(false);
  });
  it("sin secreto configurado o sin encabezado nunca autoriza", () => {
    expect(portadorCoincide("Bearer ", "")).toBe(false);
    expect(portadorCoincide("Bearer undefined", undefined)).toBe(false);
    expect(portadorCoincide(null, "abc123")).toBe(false);
  });
});
