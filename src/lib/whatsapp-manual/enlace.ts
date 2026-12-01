import { normalizarTelefonoWhatsApp, type MotivoTelefonoInvalido } from "./telefono";

/**
 * Enlace oficial «Click to Chat»: https://wa.me/NUMERO?text=MENSAJE_CODIFICADO
 *
 * Abrir este enlace NO envía nada: solo abre WhatsApp con el chat y el texto prellenados. El envío lo hace la persona, a mano.
 * Este módulo es la ÚNICA fuente de construcción de enlaces: ningún componente debe armar `wa.me` por su cuenta.
 */

/** Límite prudente de la URL completa: por encima algunos navegadores y la app móvil la truncan o la rechazan. */
export const LONGITUD_MAXIMA_URL = 2000;
const BASE = "https://wa.me/";

export type ResultadoEnlace =
  | { ok: true; url: string; digitos: string }
  | { ok: false; motivo: MotivoTelefonoInvalido | "MENSAJE_LARGO"; mensaje: string };

/** Unifica saltos de línea, quita caracteres de control (salvo \n) y recorta espacios sobrantes en los extremos. */
export function limpiarMensaje(mensaje: string | null | undefined): string {
  return (mensaje ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function construirEnlaceWhatsApp(telefono: string | null | undefined, mensaje?: string | null): ResultadoEnlace {
  const tel = normalizarTelefonoWhatsApp(telefono);
  if (!tel.ok) return { ok: false, motivo: tel.motivo, mensaje: tel.mensaje };

  const texto = limpiarMensaje(mensaje);
  // encodeURIComponent codifica tildes, emojis, saltos de línea, «&», «#», «?» y «%» (todo lo que rompería la consulta).
  const url = texto ? `${BASE}${tel.digitos}?text=${encodeURIComponent(texto)}` : `${BASE}${tel.digitos}`;
  if (url.length > LONGITUD_MAXIMA_URL) {
    return { ok: false, motivo: "MENSAJE_LARGO", mensaje: "El mensaje es demasiado largo para abrirlo en WhatsApp. Acórtalo un poco." };
  }
  return { ok: true, url, digitos: tel.digitos };
}
