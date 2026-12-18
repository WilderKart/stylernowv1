import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { construirCorreoFactura } from "@/lib/fe/correos";

const base = {
  numero: "SETP1099000001",
  emisor: { razon_social: "Barbería <A> SAS", nit: "900111222", dv: "3", correo_contacto: "a@barberia.test" },
  comprador: { razon_social: "Ana Pérez" },
  total: 50000,
  fecha: "18/12/2026",
  cufe: "CUFE-DE-PRUEBA-0001",
};

describe("correo de factura al cliente", () => {
  it("nombra a la barbería como emisora y a KIAI como proveedor tecnológico, con el CUFE", () => {
    const c = construirCorreoFactura(base, "ana@test.co");
    expect(c.para).toBe("ana@test.co");
    expect(c.asunto).toContain("SETP1099000001");
    expect(c.html).toContain("900111222-3");
    expect(c.html).toContain("CUFE-DE-PRUEBA-0001");
    expect(c.html).toContain("KIAI");
  });
  it("escapa el HTML de los datos del negocio", () => {
    const c = construirCorreoFactura(base, "ana@test.co");
    expect(c.html).not.toContain("<A>");
    expect(c.html).toContain("&lt;A&gt;");
  });
  it("adjunta PDF y XML solo si existen (nunca inventa archivos)", () => {
    expect(construirCorreoFactura(base, "a@b.co").adjuntos).toHaveLength(0);
    const c = construirCorreoFactura({ ...base, pdfB64: "JVBERi0=", xmlB64: "PD94bWw=" }, "a@b.co");
    expect(c.adjuntos.map((a) => a.filename)).toEqual(["SETP1099000001.pdf", "SETP1099000001.xml"]);
  });
});
