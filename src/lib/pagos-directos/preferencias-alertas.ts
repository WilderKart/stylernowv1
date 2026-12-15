/**
 * Preferencias de aviso para pagos por verificar: sonido y vibración dentro del panel. Por usuario y por dispositivo
 * (localStorage), TODAS apagadas hasta que la persona las active; nunca se pide permiso de notificaciones al abrir. El push
 * (aviso con la app cerrada) lo gestiona `ActivarAvisos` con su propio botón; los pagos funcionan igual con todo apagado.
 */
export interface PreferenciasAlertasPagos {
  sonido: boolean;
  vibracion: boolean;
}

export const PREFERENCIAS_APAGADAS: PreferenciasAlertasPagos = { sonido: false, vibracion: false };

export interface Almacen {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function claveAlertasPagos(userId: string): string {
  return `sn_alertas_pagos:v1:${userId}`;
}

export function leerPreferencias(almacen: Almacen | null, userId: string): PreferenciasAlertasPagos {
  if (!almacen || !userId) return PREFERENCIAS_APAGADAS;
  try {
    const bruto = almacen.getItem(claveAlertasPagos(userId));
    if (!bruto) return PREFERENCIAS_APAGADAS;
    const j = JSON.parse(bruto) as Partial<PreferenciasAlertasPagos>;
    return { sonido: j.sonido === true, vibracion: j.vibracion === true };
  } catch {
    return PREFERENCIAS_APAGADAS;
  }
}

export function guardarPreferencias(almacen: Almacen | null, userId: string, p: PreferenciasAlertasPagos): void {
  if (!almacen || !userId) return;
  try {
    almacen.setItem(claveAlertasPagos(userId), JSON.stringify({ sonido: p.sonido === true, vibracion: p.vibracion === true }));
  } catch {
    /* sin almacenamiento (modo privado): la preferencia vale solo mientras la pestaña esté abierta */
  }
}

/** IDs de pagos que aparecen ahora y no estaban antes: base de la alerta «llegó un comprobante nuevo». */
export function pagosNuevos(anteriores: ReadonlySet<string>, actuales: readonly string[]): string[] {
  return actuales.filter((id) => !anteriores.has(id));
}
