import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checksumEvento, firmaIntegridad, verificarEvento, type EventoWompi } from "@/lib/pagos/wompi/firma";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("Wompi · firma de integridad del checkout", () => {
  it("es SHA-256 de referencia + centavos + moneda + secreto", () => {
    expect(firmaIntegridad({ referencia: "SN-abc-1", montoCentavos: 3000000, moneda: "COP", secreto: "test_integrity_x" })).toBe(sha("SN-abc-13000000COPtest_integrity_x"));
  });
  it("con expiración, la fecha entra antes del secreto", () => {
    const f = firmaIntegridad({ referencia: "r", montoCentavos: 100, moneda: "COP", expiracion: "2026-12-18T20:00:00.000Z", secreto: "s" });
    expect(f).toBe(sha("r100COP2026-12-18T20:00:00.000Zs"));
    expect(f).not.toBe(firmaIntegridad({ referencia: "r", montoCentavos: 100, moneda: "COP", secreto: "s" }));
  });
  it("cambia si cambia el monto, la referencia o el secreto de la barbería", () => {
    const base = { referencia: "r", montoCentavos: 100, moneda: "COP", secreto: "s" };
    const f = firmaIntegridad(base);
    expect(firmaIntegridad({ ...base, montoCentavos: 101 })).not.toBe(f);
    expect(firmaIntegridad({ ...base, referencia: "r2" })).not.toBe(f);
    expect(firmaIntegridad({ ...base, secreto: "otra-barberia" })).not.toBe(f);
  });
});

function evento(secreto: string, tx = { id: "1234-abc", status: "APPROVED", amount_in_cents: 3000000 }): EventoWompi {
  const e: EventoWompi = { event: "transaction.updated", data: { transaction: { ...tx, reference: "SN-x-1", currency: "COP" } }, timestamp: 1796000000,
    signature: { properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"], checksum: "" } };
  e.signature!.checksum = sha(`${tx.id}${tx.status}${tx.amount_in_cents}${e.timestamp}${secreto}`);
  return e;
}

describe("Wompi · checksum de eventos (webhook multi-tenant)", () => {
  it("acepta un evento firmado con el secreto de ESA barbería", () => {
    const e = evento("prod_events_A");
    expect(checksumEvento(e, "prod_events_A")).toBe(e.signature!.checksum);
    expect(verificarEvento(e, e.signature!.checksum, "prod_events_A")).toBe(true);
    expect(verificarEvento(e, null, "prod_events_A")).toBe(true);
  });
  it("rechaza el secreto de otra barbería (aislamiento entre tenants)", () => {
    expect(verificarEvento(evento("prod_events_A"), null, "prod_events_B")).toBe(false);
  });
  it("rechaza un evento manipulado (monto o estado cambiados)", () => {
    const e = evento("s");
    e.data!.transaction!.amount_in_cents = 1;
    expect(verificarEvento(e, null, "s")).toBe(false);
    const e2 = evento("s");
    e2.data!.transaction!.status = "DECLINED";
    expect(verificarEvento(e2, null, "s")).toBe(false);
  });
  it("rechaza si la cabecera no coincide con el cuerpo, o falta una propiedad firmada", () => {
    const e = evento("s");
    expect(verificarEvento(e, "0".repeat(64), "s")).toBe(false);
    const sinProp: EventoWompi = { ...evento("s"), signature: { properties: ["transaction.no_existe"], checksum: e.signature!.checksum } };
    expect(checksumEvento(sinProp, "s")).toBeNull();
    expect(verificarEvento(sinProp, null, "s")).toBe(false);
  });
  it("rechaza checksum con formato inválido o evento sin firma", () => {
    expect(verificarEvento({ ...evento("s"), signature: { properties: ["transaction.id"], checksum: "zzz" } }, null, "s")).toBe(false);
    expect(verificarEvento({ event: "transaction.updated" }, null, "s")).toBe(false);
  });
});
