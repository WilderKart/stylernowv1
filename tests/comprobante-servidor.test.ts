import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { rutaValida, TAMANO_MAXIMO, tipoPorBytesMagicos, validarBytesComprobante } from "@/lib/pagos-directos/comprobante";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP"), 1, 2]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const NEGOCIO = "b9240001-0000-4000-8000-00000000000a";
const RESERVA = "f1240001-0000-4000-8000-000000000001";

describe("comprobante · tipo real por bytes mágicos", () => {
  it("reconoce PNG, JPEG y WEBP", () => {
    expect(tipoPorBytesMagicos(PNG)).toBe("image/png");
    expect(tipoPorBytesMagicos(JPG)).toBe("image/jpeg");
    expect(tipoPorBytesMagicos(WEBP)).toBe("image/webp");
  });

  it("acepta PDF por bytes mágicos y rechaza HTML o SVG aunque se llamen .png", () => {
    expect(tipoPorBytesMagicos(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(tipoPorBytesMagicos(Buffer.from("<html><script>"))).toBeNull();
    expect(tipoPorBytesMagicos(Buffer.from("<svg xmlns="))).toBeNull();
  });
});

describe("comprobante · validación de bytes", () => {
  it("acepta un archivo cuyo SHA-256 es el declarado", () => {
    expect(validarBytesComprobante(PNG, sha(PNG))).toEqual({ ok: true, tipo: "image/png" });
  });

  it("rechaza si el hash no corresponde al archivo", () => {
    expect(validarBytesComprobante(PNG, sha(JPG))).toEqual({ ok: false, motivo: "HASH_NO_COINCIDE" });
  });

  it("rechaza vacío, demasiado grande o tipo no permitido", () => {
    expect(validarBytesComprobante(new Uint8Array(), sha(new Uint8Array()))).toEqual({ ok: false, motivo: "VACIO" });
    const grande = new Uint8Array(TAMANO_MAXIMO + 1);
    grande.set(PNG);
    expect(validarBytesComprobante(grande, sha(grande))).toEqual({ ok: false, motivo: "MUY_GRANDE" });
    const pdf = Buffer.from("%PDF-1.7 hola");
    expect(validarBytesComprobante(pdf, sha(pdf))).toEqual({ ok: true, tipo: "application/pdf" });
  });
});

describe("comprobante · ruta", () => {
  const hash = sha(PNG);
  it("acepta <negocio>/<reserva>/<hash12>-<sello>.<ext>", () => {
    expect(rutaValida(`${NEGOCIO}/${RESERVA}/${hash.slice(0, 12)}-lz3k9.png`, RESERVA, hash)).toBe(true);
  });

  it("rechaza otra reserva, otro hash, subir de carpeta o rutas extra", () => {
    expect(rutaValida(`${NEGOCIO}/otra/${hash.slice(0, 12)}-a.png`, RESERVA, hash)).toBe(false);
    expect(rutaValida(`${NEGOCIO}/${RESERVA}/000000000000-a.png`, RESERVA, hash)).toBe(false);
    expect(rutaValida(`${NEGOCIO}/${RESERVA}/../${hash.slice(0, 12)}-a.png`, RESERVA, hash)).toBe(false);
    expect(rutaValida(`${NEGOCIO}/${RESERVA}/x/${hash.slice(0, 12)}-a.png`, RESERVA, hash)).toBe(false);
    expect(rutaValida(`${NEGOCIO}/${RESERVA}/${hash.slice(0, 12)}-a.png`, RESERVA, "no-es-hash")).toBe(false);
  });
});
