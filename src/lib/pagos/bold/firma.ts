import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Firma de los webhooks de Bold (cabecera `x-bold-signature`).
 *
 * Algoritmo documentado por Bold: HMAC-SHA256, en hexadecimal, del cuerpo CRUDO codificado en Base64.
 * La llave es la llave secreta de la cuenta (producción) o la cadena vacía (pruebas). Cuál de las dos se usa lo
 * decide el registro guardado del cobro (`pago_bold.is_sandbox`), nunca el contenido del webhook.
 *
 * Una firma con llave vacía la puede fabricar cualquiera: por eso la firma sola nunca activa nada; el servidor
 * confirma después el cobro consultando a Bold con la llave de identidad.
 */
export function firmaBold(cuerpoCrudo: string, llave: string): string {
  return createHmac("sha256", llave).update(Buffer.from(cuerpoCrudo, "utf8").toString("base64")).digest("hex");
}

export function verificarFirmaBold(cuerpoCrudo: string, cabecera: string | null | undefined, llave: string): boolean {
  const recibida = (cabecera ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recibida)) return false;
  const esperada = firmaBold(cuerpoCrudo, llave);
  return timingSafeEqual(Buffer.from(recibida, "hex"), Buffer.from(esperada, "hex"));
}
