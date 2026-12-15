import { calcularSaldo, estadoVisualPago, vistaEstadoVisual } from "@/lib/pagos-directos/estado-visual";
import { describe, expect, it } from "vitest";

describe("estado visual único de pagos directos", () => {
  it("sin comprobante: pendiente de pago", () => {
    expect(estadoVisualPago({ reservaEstado: "PENDIENTE_PAGO", pagoEstado: null })).toBe("PENDIENTE_PAGO");
  });
  it("con comprobante recibido NUNCA vuelve a «pendiente de pago» (la contradicción original)", () => {
    expect(estadoVisualPago({ reservaEstado: "PENDIENTE_PAGO", pagoEstado: "REPORTADO" })).toBe("PAGO_PENDIENTE_CONFIRMACION");
    const v = vistaEstadoVisual({ reservaEstado: "PENDIENTE_PAGO", pagoEstado: "REPORTADO" })!;
    expect(v.claveTitulo).toBe("ev.verificando_titulo");
    expect(v.claveTitulo).not.toBe("rv.titulo_pendiente");
  });
  it("importe distinto: requiere revisión de monto", () => {
    expect(estadoVisualPago({ reservaEstado: "PENDIENTE_PAGO", pagoEstado: "REPORTADO", requiereRevisionMonto: true })).toBe("REQUIERE_REVISION_MONTO");
  });
  it("verificado: reserva confirmada", () => {
    expect(estadoVisualPago({ reservaEstado: "CONFIRMADA", pagoEstado: "VERIFICADO" })).toBe("RESERVA_CONFIRMADA");
  });
  it("rechazado o no verificado: pago no confirmado", () => {
    expect(estadoVisualPago({ reservaEstado: "CANCELADA", canceladoMotivo: "PAGO_RECHAZADO", pagoEstado: "RECHAZADO" })).toBe("PAGO_NO_CONFIRMADO");
    expect(estadoVisualPago({ reservaEstado: "CANCELADA", canceladoMotivo: "PAGO_NO_VERIFICADO" })).toBe("PAGO_NO_CONFIRMADO");
  });
  it("vencida solo cuando el servidor canceló por expiración", () => {
    expect(estadoVisualPago({ reservaEstado: "CANCELADA", canceladoMotivo: "PAGO_EXPIRADO" })).toBe("SOLICITUD_VENCIDA");
    expect(estadoVisualPago({ reservaEstado: "CANCELADA", canceladoMotivo: "VERIFICACION_VENCIDA", pagoEstado: "REPORTADO" })).toBe("SOLICITUD_VENCIDA");
    // Pendiente aunque expira_at ya pasó: mientras el servidor no la cancele NO se declara vencida.
    expect(estadoVisualPago({ reservaEstado: "PENDIENTE_PAGO", pagoEstado: "REPORTADO" })).not.toBe("SOLICITUD_VENCIDA");
  });
  it("reservas sin relación con el pago devuelven null (se usa el estado normal)", () => {
    expect(estadoVisualPago({ reservaEstado: "COMPLETADA" })).toBeNull();
    expect(estadoVisualPago({ reservaEstado: "EN_CURSO" })).toBeNull();
    expect(estadoVisualPago({ reservaEstado: "CANCELADA", canceladoMotivo: "CLIENTE" })).toBeNull();
  });
  it("el mensaje de comprobante recibido no menciona «Falta pagar»", async () => {
    const { es } = (await import("@/lib/i18n/diccionario")) as unknown as { es?: Record<string, string> };
    if (es) expect(es["ev.verificando_msg"]).not.toMatch(/falta pagar/i);
  });
});

describe("saldo calculado (no guardado)", () => {
  it("anticipo de $10.000 sobre $30.000 deja saldo de $20.000", () => {
    expect(calcularSaldo(30000, 10000)).toEqual({ saldo: 20000, totalmentePagado: false });
  });
  it("pago total deja saldo 0 y «totalmente pagado»", () => {
    expect(calcularSaldo(30000, 30000)).toEqual({ saldo: 0, totalmentePagado: true });
  });
  it("sin pago confirmado el saldo es el total; nunca negativo", () => {
    expect(calcularSaldo(30000, 0).saldo).toBe(30000);
    expect(calcularSaldo(30000, 35000).saldo).toBe(0);
  });
});
