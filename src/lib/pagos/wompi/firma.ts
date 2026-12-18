import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Firmas de Wompi (documentación oficial, docs.wompi.co):
 *  - Integridad del checkout: SHA-256 de `referencia + monto_en_centavos + moneda [+ expiración] + secreto_de_integridad`.
 *  - Checksum de eventos: SHA-256 de los valores de `signature.properties` (en el orden recibido) + `timestamp` + secreto_de_eventos.
 * Se calculan SIEMPRE en el servidor con los secretos de la barbería dueña del cobro.
 */

const sha256 = (texto: string) => createHash("sha256").update(texto, "utf8").digest("hex");

export function firmaIntegridad(p: { referencia: string; montoCentavos: number; moneda: string; expiracion?: string | null; secreto: string }): string {
  return sha256(`${p.referencia}${p.montoCentavos}${p.moneda}${p.expiracion ?? ""}${p.secreto}`);
}

function valorEnRuta(obj: unknown, ruta: string): unknown {
  return ruta.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

export interface EventoWompi {
  event?: string;
  data?: { transaction?: { id?: string; reference?: string; status?: string; amount_in_cents?: number; currency?: string } } & Record<string, unknown>;
  timestamp?: number | string;
  signature?: { properties?: string[]; checksum?: string };
}

/** Calcula el checksum esperado de un evento; null si el evento no trae lo necesario para calcularlo. */
export function checksumEvento(evento: EventoWompi, secretoEventos: string): string | null {
  const props = evento.signature?.properties;
  if (!Array.isArray(props) || props.length === 0 || evento.timestamp === undefined || evento.timestamp === null) return null;
  let base = "";
  for (const ruta of props) {
    const v = valorEnRuta(evento.data, ruta.replace(/^data\./, ""));
    if (v === undefined || v === null) return null;   // una propiedad ausente nunca se trata como cadena vacía
    base += String(v);
  }
  return sha256(`${base}${evento.timestamp}${secretoEventos}`);
}

/** ¿El checksum del evento (cuerpo y cabecera `X-Event-Checksum`) coincide con el calculado con el secreto de ESTA barbería? */
export function verificarEvento(evento: EventoWompi, cabeceraChecksum: string | null | undefined, secretoEventos: string): boolean {
  const esperado = checksumEvento(evento, secretoEventos);
  const enCuerpo = (evento.signature?.checksum ?? "").trim().toLowerCase();
  if (!esperado || !/^[0-9a-f]{64}$/.test(enCuerpo)) return false;
  const enCabecera = (cabeceraChecksum ?? "").trim().toLowerCase();
  // Si Wompi manda también la cabecera, debe ser la misma que la del cuerpo.
  if (enCabecera && enCabecera !== enCuerpo) return false;
  const a = Buffer.from(esperado), b = Buffer.from(enCuerpo);
  return a.length === b.length && timingSafeEqual(a, b);
}
