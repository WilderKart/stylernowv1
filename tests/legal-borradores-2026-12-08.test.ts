import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Borradores del punto 16: no publicados. La prueba protege lo que no debe perderse al editarlos.
const dir = join(__dirname, "..", "docs", "legal", "borradores_2026_12_08");
const leer = (f: string) => readFileSync(join(dir, f), "utf8");

describe("borradores legales 2026-12-08", () => {
  const terminos = leer("TERMINOS_v6_borrador.txt");
  const politica = leer("POLITICA_DATOS_v4_borrador.txt");

  it("identifican al responsable con su NIT y se marcan como borrador no publicado", () => {
    for (const t of [terminos, politica]) {
      expect(t).toContain("TAWILSTACK S.A.S., con NIT 902127652-0");
      expect(t).toMatch(/BORRADOR PARA REVISIÓN JURÍDICA/);
    }
  });

  it("los términos describen el pago directo y ya no el cobro de reservas por Mercado Pago", () => {
    expect(terminos).not.toContain("Mercado Pago");
    expect(terminos).toContain("Reserva pendiente hasta la verificación");
    expect(terminos).toContain("comisión del 0 %");
    expect(terminos).toContain("no recibe, custodia, administra ni reembolsa");
  });

  it("la numeración de la sección 8 no repite literales", () => {
    const s8 = terminos.slice(terminos.indexOf("8. Planes"), terminos.indexOf("9. Obligaciones"));
    const literales = [...s8.matchAll(/^\(([a-z])\)/gm)].map((m) => m[1]);
    expect(literales).toEqual("abcdefghij".split(""));
  });

  it("la política cubre comprobantes, huella y WhatsApp manual", () => {
    expect(politica).toContain("SHA-256");
    expect(politica).toContain("comprobante de un pago directo se conserva");
    expect(politica).toContain("Contactos por WhatsApp");
    expect(politica).not.toMatch(/imagen o PDF/);
  });

  it("no contienen secretos", () => {
    for (const t of [terminos, politica, leer("NOTAS_PARA_ABOGADO.md"), leer("TEXTOS_PAGO_DIRECTO_Y_WHATSAPP.md")]) {
      expect(t).not.toMatch(/(sk_|eyJhbGci|service_role_key|APP_USR-|password\s*=)/i);
    }
  });
});
