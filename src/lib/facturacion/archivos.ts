import { createHash } from "node:crypto";
import type { ClaseArchivo, Emision } from "./tipos";

export const BUCKET_FISCAL = "documentos-fiscales";
const MAX_BYTES = 8 * 1024 * 1024;
const EXTENSION: Record<ClaseArchivo, { ext: string; tipo: string }> = {
  xml: { ext: "xml", tipo: "application/xml" },
  adjunto: { ext: "attached", tipo: "application/octet-stream" },
  pdf: { ext: "pdf", tipo: "application/pdf" },
};

/**
 * Valida que el archivo sea del tipo esperado y, si es XML legible, que corresponda a ESTE documento (CUFE y NIT del adquirente).
 * Devuelve el motivo del rechazo o null.
 */
export function problemaDeArchivo(clase: ClaseArchivo, contenido: Buffer, e: Emision, cufe: string): string | null {
  if (contenido.length === 0 || contenido.length > MAX_BYTES) return "TAMANO_INVALIDO";
  const inicio = contenido.subarray(0, 100).toString("utf8").replace(/^﻿/, "").trimStart();
  if (clase === "pdf") return inicio.startsWith("%PDF") ? null : "NO_ES_PDF";
  const esZip = contenido.subarray(0, 2).toString("latin1") === "PK";
  if (clase === "adjunto" && esZip) return null;
  if (!inicio.startsWith("<")) return clase === "xml" ? "NO_ES_XML" : "ADJUNTO_NO_RECONOCIDO";
  const xml = contenido.toString("utf8");
  if (!xml.includes(cufe)) return "EL_XML_NO_CONTIENE_EL_CUFE";
  if (!xml.includes(e.adquirente.numero)) return "EL_XML_NO_CORRESPONDE_AL_ADQUIRENTE";
  return null;
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Ruta fijada por el servidor: emisor/entorno/año/negocio/documento. El navegador nunca elige rutas. */
export function rutaArchivo(d: { id: string; negocio_id: string }, e: Emision, clase: ClaseArchivo): { ruta: string; tipo: string } {
  const { ext, tipo } = EXTENSION[clase];
  return { ruta: `${e.emisor.nit}/${e.entorno}/${e.fecha.slice(0, 4)}/${d.negocio_id}/${d.id}/${e.prefijo}${e.numero}.${ext}`, tipo };
}

export function nombreDescarga(e: { prefijo: string; numero: number }, clase: ClaseArchivo) {
  return `${e.prefijo}${e.numero}.${clase === "adjunto" ? "zip" : clase}`;
}
