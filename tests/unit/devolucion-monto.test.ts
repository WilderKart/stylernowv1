import { describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: {} }));
vi.mock("@/app/panel/pos/actions", () => ({ registrarDevolucionPOS: vi.fn() }));
vi.mock("@/app/panel/pos/ventas/actions", () => ({ detalleVenta: vi.fn(), listarVentas: vi.fn() }));

import { calcularMontoDevolucion } from "@/app/panel/pos/ventas/lista-ventas";

describe("monto de la devolución", () => {
  it("sin descuento devuelve lo elegido", () => {
    expect(calcularMontoDevolucion({ bruto: 80000, cobrado: 80000 }, 30000)).toBe(30000);
  });
  it("con descuento (cobrado < bruto) devuelve proporcional, nunca más de lo pagado", () => {
    expect(calcularMontoDevolucion({ bruto: 100000, cobrado: 80000 }, 50000)).toBe(40000);
    expect(calcularMontoDevolucion({ bruto: 50000, cobrado: 80000 }, 50000)).toBe(50000);
  });
  it("sin bruto no divide por cero", () => {
    expect(calcularMontoDevolucion({ bruto: 0, cobrado: 0 }, 0)).toBe(0);
  });
});
