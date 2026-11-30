import { createHash, timingSafeEqual } from "node:crypto";

/**
 * ¿El encabezado `Authorization` es exactamente `Bearer <secreto>`? Comparación en tiempo constante:
 * se comparan los SHA-256 de ambos (misma longitud siempre), así ni el contenido ni la longitud del
 * secreto se filtran por el tiempo de respuesta. Un secreto vacío o ausente nunca autoriza.
 */
export function portadorCoincide(encabezado: string | null | undefined, secreto: string | null | undefined): boolean {
  const s = secreto?.trim();
  if (!s || !encabezado) return false;
  const hash = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(hash(encabezado), hash(`Bearer ${s}`));
}
