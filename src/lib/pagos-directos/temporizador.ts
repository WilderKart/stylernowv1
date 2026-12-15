/**
 * Lógica pura del temporizador de pago directo. El reloj NO es la fuente de verdad: el vencimiento (`expira_at`) y la hora
 * actual salen de la base de datos (migración 230). El navegador solo calcula `expira - (ahora del navegador + desfase)`, y el
 * desfase se recalcula cada vez que se consulta al servidor; nada aquí cuenta segundos por su cuenta (no hay «restar 1 por tick»).
 */

export type NivelTemporizador = "normal" | "advertencia" | "alerta" | "vencido";

/** 10:00–04:00 normal · 03:59–02:00 advertencia · 01:59–00:01 alerta · 00:00 vencido. */
export function nivelTemporizador(restanteSeg: number): NivelTemporizador {
  if (restanteSeg <= 0) return "vencido";
  if (restanteSeg < 120) return "alerta";
  if (restanteSeg < 240) return "advertencia";
  return "normal";
}

/** Desfase del reloj del navegador respecto al del servidor, medido al recibir la respuesta. */
export function desfaseReloj(ahoraServidorMs: number, ahoraNavegadorMs: number): number {
  return ahoraServidorMs - ahoraNavegadorMs;
}

/** Milisegundos que faltan hasta el vencimiento según el reloj del servidor; nunca negativo. */
export function restanteMs(expiraMs: number, ahoraNavegadorMs: number, desfaseMs: number): number {
  return Math.max(0, expiraMs - (ahoraNavegadorMs + desfaseMs));
}

/** Segundos para mostrar: se redondea hacia arriba, así «00:00» solo aparece cuando de verdad llegó a cero. */
export function segundosParaMostrar(restante: number): number {
  return Math.ceil(restante / 1000);
}

export function formatoMMSS(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Texto largo para el segundo plazo (verificación del negocio): «59 min», «1 h 05 min». */
export function formatoPlazoLargo(segundos: number): string {
  const m = Math.max(0, Math.ceil(segundos / 60));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Evita consultas excesivas: a lo sumo una cada `minimoMs` salvo que se fuerce. */
export function puedeConsultar(ultimaMs: number, ahoraMs: number, minimoMs: number, forzar = false): boolean {
  return forzar || ahoraMs - ultimaMs >= minimoMs;
}

export const DURACION_PAGO_SEG = 600;
