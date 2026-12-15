/**
 * Lógica pura del odómetro (columnas numéricas verticales). Cada dígito es una columna con 3 ciclos 0-9 (30 filas); la columna se
 * desplaza con translateY(alto × posición × -1). Los giros son circulares: 0→9 y 9→0 mueven UNA sola posición, no recorren la
 * columna. Tras cada movimiento se «re-centra» sin animación en el ciclo del medio para tener siempre margen en ambos sentidos.
 */
export const CICLOS = 3;
export const FILAS = 10 * CICLOS;
/** Posición inicial de un dígito: ciclo del medio. */
export function posicionInicial(digito: number): number {
  return 10 + (((digito % 10) + 10) % 10);
}

/** Paso circular más corto entre dos dígitos: en [-5, 4]. 0→9 = -1, 9→0 = +1, 5→4 = -1. */
export function pasoCircular(desde: number, hasta: number): number {
  const d = ((((hasta - desde) % 10) + 10) % 10);
  return d > 5 ? d - 10 : d;
}

/** Nueva posición tras mostrar `hasta`. Si se saliera de la columna, se salta directo al ciclo del medio. */
export function siguientePosicion(pos: number, hasta: number): { pos: number; animar: boolean } {
  const paso = pasoCircular(((pos % 10) + 10) % 10, hasta);
  const nueva = pos + paso;
  if (nueva < 0 || nueva >= FILAS) return { pos: posicionInicial(hasta), animar: false };
  return { pos: nueva, animar: paso !== 0 };
}

/** Re-centrado silencioso al ciclo del medio conservando el dígito visible. */
export function recentrar(pos: number): number {
  return posicionInicial(pos % 10);
}

/** «MM:SS»; con 100 min o más pasa a «H:MM:SS» (plazos de verificación largos, hasta 24 h). */
export function formatoCuenta(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const dos = (n: number) => String(n).padStart(2, "0");
  if (s >= 6000) return `${h}:${dos(m)}:${dos(ss)}`;
  return `${dos(Math.floor(s / 60))}:${dos(ss)}`;
}
