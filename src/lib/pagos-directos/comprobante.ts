import "server-only";

import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Validación EN EL SERVIDOR del comprobante de pago directo (punto 7 del programa de cierre).
 *
 * El navegador sube la imagen al bucket privado `pagos-directos` y declara su SHA-256. Aquí se descarga el archivo con
 * la cuenta de servicio y se comprueba: que exista, que esté en la ruta de esa reserva, que pese ≤ 2 MiB, que sea de
 * verdad PNG/JPEG/WEBP/PDF (bytes mágicos, no la extensión) y que su SHA-256 sea el declarado. Así el hash que guarda la base
 * —y con el que detecta comprobantes duplicados— corresponde al archivo real.
 */
export const BUCKET_COMPROBANTES = "pagos-directos";
export const TAMANO_MAXIMO = 2 * 1024 * 1024;

export type MotivoComprobante = "RUTA_INVALIDA" | "NO_ENCONTRADO" | "VACIO" | "MUY_GRANDE" | "TIPO_NO_PERMITIDO" | "HASH_NO_COINCIDE";

export const MENSAJES_COMPROBANTE: Record<MotivoComprobante, string> = {
  RUTA_INVALIDA: "El comprobante no corresponde a esta reserva. Súbelo de nuevo.",
  NO_ENCONTRADO: "No encontramos el comprobante que subiste. Súbelo de nuevo.",
  VACIO: "El comprobante está vacío. Súbelo de nuevo.",
  MUY_GRANDE: "El comprobante pesa más de 2 MB. Toma una captura más liviana.",
  TIPO_NO_PERMITIDO: "El comprobante debe ser una imagen (PNG, JPG, WEBP) o un PDF.",
  HASH_NO_COINCIDE: "El comprobante cambió mientras se enviaba. Súbelo de nuevo.",
};

export type ResultadoComprobante = { ok: true; tipo: "image/png" | "image/jpeg" | "image/webp" | "application/pdf" } | { ok: false; motivo: MotivoComprobante };

/** Tipo real del archivo por sus primeros bytes; null si no es PNG, JPEG ni WEBP. */
export function tipoPorBytesMagicos(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf";   // %PDF-
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return "image/png";
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") {
    return "image/webp";
  }
  return null;
}

/** La ruta debe ser <uuid negocio>/<reservaId>/<primeros 12 del hash>-<sello>.<ext>, sin subir de carpeta. */
export function rutaValida(ruta: string, reservaId: string, hash: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(hash)) return false;
  const partes = ruta.split("/");
  if (partes.length !== 3 || partes.some((p) => p === "" || p === "." || p === "..")) return false;
  const [negocio, reserva, archivo] = partes;
  return /^[0-9a-f-]{36}$/i.test(negocio) && reserva === reservaId && archivo.startsWith(`${hash.slice(0, 12)}-`) && /^[\w.-]+$/.test(archivo);
}

/** Validación pura de los bytes ya descargados. */
export function validarBytesComprobante(bytes: Uint8Array, hashDeclarado: string): ResultadoComprobante {
  if (bytes.length === 0) return { ok: false, motivo: "VACIO" };
  if (bytes.length > TAMANO_MAXIMO) return { ok: false, motivo: "MUY_GRANDE" };
  const tipo = tipoPorBytesMagicos(bytes);
  if (!tipo) return { ok: false, motivo: "TIPO_NO_PERMITIDO" };
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== hashDeclarado) return { ok: false, motivo: "HASH_NO_COINCIDE" };
  return { ok: true, tipo };
}

/** Descarga el comprobante con la cuenta de servicio y lo valida. */
export async function verificarComprobanteEnServidor(ruta: string, reservaId: string, hashDeclarado: string): Promise<ResultadoComprobante> {
  if (!rutaValida(ruta, reservaId, hashDeclarado)) return { ok: false, motivo: "RUTA_INVALIDA" };
  const { data, error } = await createAdminClient().storage.from(BUCKET_COMPROBANTES).download(ruta);
  if (error || !data) return { ok: false, motivo: "NO_ENCONTRADO" };
  return validarBytesComprobante(new Uint8Array(await data.arrayBuffer()), hashDeclarado);
}

/** Deja constancia en la base de que el servidor verificó el archivo (migración 224). Nunca rompe el flujo del cliente. */
export async function marcarComprobanteVerificado(pagoId: string, hash: string): Promise<boolean> {
  try {
    const { data } = await (createAdminClient() as unknown as {
      rpc: (n: string, a: object) => Promise<{ data: boolean | null }>;
    }).rpc("pago_directo_marcar_comprobante_srv", { p_pago_id: pagoId, p_hash: hash });
    return data === true;
  } catch (e) {
    console.error("[pago-directo] no se pudo marcar el comprobante como verificado", pagoId, e instanceof Error ? e.message : e);
    return false;
  }
}
