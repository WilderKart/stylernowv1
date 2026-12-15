import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { formatearCelular, mascaraCorreo, mascaraEnlace, mascaraUltimos, normalizarCelular, normalizarMedio } from "@/lib/pagos-directos/medios";
import {
  desfaseReloj, formatoMMSS, nivelTemporizador, puedeConsultar, restanteMs, segundosParaMostrar,
} from "@/lib/pagos-directos/temporizador";
import { tipoPorBytesMagicos, validarBytesComprobante } from "@/lib/pagos-directos/comprobante";
import { createHash } from "node:crypto";

describe("medios de pago: validación y enmascarado", () => {
  it("Nequi acepta +57 y espacios y enmascara", () => {
    const m = normalizarMedio({ tipo: "NEQUI", valor: "+57 300 123 4567" });
    expect(m.ok && m.identificador).toBe("3001234567");
    expect(m.ok && m.mascara).toBe("•••• 4567");
  });
  it("rechaza un celular inválido", () => {
    expect(normalizarMedio({ tipo: "DAVIPLATA", valor: "123" }).ok).toBe(false);
    expect(normalizarCelular("2001234567")).toBeNull();
  });
  it("cuenta bancaria exige banco, tipo y titular y no deja el número en la máscara", () => {
    expect(normalizarMedio({ tipo: "CUENTA_BANCARIA", valor: "123456789012", entidad: "Bancolombia", cuentaTipo: "AHORROS" }).ok).toBe(false);
    const m = normalizarMedio({ tipo: "CUENTA_BANCARIA", valor: "123456789012", entidad: "Bancolombia", cuentaTipo: "AHORROS", titular: "Barbería Uno" });
    expect(m.ok).toBe(true);
    if (m.ok) {
      expect(m.cuentaNumero).toBe("123456789012");
      expect(m.mascara).not.toContain("12345678");
      expect(m.mascara.endsWith("9012")).toBe(true);
    }
  });
  it("llave por correo se enmascara; el enlace solo muestra el dominio y exige https", () => {
    expect(mascaraCorreo("juan@gmail.com")).toBe("j•••@gmail.com");
    expect(mascaraEnlace("https://pagos.ejemplo.co/c/abc123?x=1")).toBe("pagos.ejemplo.co/•••");
    expect(normalizarMedio({ tipo: "LINK", valor: "http://inseguro.co" }).ok).toBe(false);
  });
  it("no acepta contraseñas ni textos raros como llave", () => {
    expect(normalizarMedio({ tipo: "LLAVE", llaveTipo: "ALFANUMERICA", valor: "mi clave 1234!!" }).ok).toBe(false);
  });
  it("utilidades de formato", () => {
    expect(mascaraUltimos("1234567890")).toBe("•••• 7890");
    expect(formatearCelular("3001234567")).toBe("300 123 4567");
  });
});

describe("temporizador: niveles y reloj del servidor", () => {
  it("niveles: 10:00–04:00 normal, 03:59–02:00 advertencia, 01:59–00:01 alerta, 00:00 vencido", () => {
    expect(nivelTemporizador(600)).toBe("normal");
    expect(nivelTemporizador(240)).toBe("normal");
    expect(nivelTemporizador(239)).toBe("advertencia");
    expect(nivelTemporizador(120)).toBe("advertencia");
    expect(nivelTemporizador(119)).toBe("alerta");
    expect(nivelTemporizador(1)).toBe("alerta");
    expect(nivelTemporizador(0)).toBe("vencido");
  });
  it("el tiempo restante sale del servidor y no se desajusta por un reloj local atrasado", () => {
    const expira = 1_000_000_000_000 + 10 * 60_000; // vence 10 min después de «ahora del servidor»
    const ahoraServidor = 1_000_000_000_000;
    const relojLocal = ahoraServidor - 3 * 3600_000; // navegador 3 h atrasado
    const d = desfaseReloj(ahoraServidor, relojLocal);
    expect(restanteMs(expira, relojLocal, d)).toBe(600_000);
    // pasan 3 minutos reales (aunque la app estuviera en segundo plano): al volver, 7:00
    expect(segundosParaMostrar(restanteMs(expira, relojLocal + 3 * 60_000, d))).toBe(420);
    // pasan 9 min 30 s → 00:30
    expect(formatoMMSS(segundosParaMostrar(restanteMs(expira, relojLocal + 570_000, d)))).toBe("00:30");
  });
  it("nunca es negativo y 00:00 solo al llegar a cero", () => {
    expect(restanteMs(1000, 5000, 0)).toBe(0);
    expect(segundosParaMostrar(1)).toBe(1);
    expect(formatoMMSS(segundosParaMostrar(0))).toBe("00:00");
    expect(formatoMMSS(600)).toBe("10:00");
  });
  it("limita las consultas al servidor", () => {
    expect(puedeConsultar(1000, 2000, 3000)).toBe(false);
    expect(puedeConsultar(1000, 4000, 3000)).toBe(true);
    expect(puedeConsultar(1000, 1500, 3000, true)).toBe(true);
  });
});

describe("comprobante PDF", () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25]);
  it("reconoce la firma %PDF-", () => {
    expect(tipoPorBytesMagicos(pdf)).toBe("application/pdf");
  });
  it("valida el hash del PDF y rechaza texto disfrazado", () => {
    const hash = createHash("sha256").update(pdf).digest("hex");
    expect(validarBytesComprobante(pdf, hash)).toEqual({ ok: true, tipo: "application/pdf" });
    const falso = new TextEncoder().encode("<html>no soy pdf</html>");
    expect(validarBytesComprobante(falso, createHash("sha256").update(falso).digest("hex"))).toEqual({ ok: false, motivo: "TIPO_NO_PERMITIDO" });
  });
});
