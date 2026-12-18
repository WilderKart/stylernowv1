/**
 * Configuración de KIAI. SOLO backend: nada de esto llega al navegador y ningún valor está en el código.
 *
 *  KIAI_FE_ENABLED            "true" para permitir llamadas reales (por defecto apagado: sin credenciales no se envía nada).
 *  KIAI_BASE_URL              URL base de la API. La documentación pública NO la fija: se debe confirmar con KIAI (pregunta Q1).
 *  KIAI_API_KEY               Clave de integración de TAWILSTACK (cabecera X-Api-Key). Se muestra una sola vez al crearla.
 *  KIAI_ESTADOS_ACEPTADOS     Lista (coma) de valores de Validaciones.Estado que significan «aceptado por la DIAN».
 *  KIAI_ESTADOS_RECHAZADOS    Ídem para «rechazado por la DIAN».
 *                             El vocabulario de Estado NO está documentado (pregunta Q4); sin estas listas, la respuesta
 *                             nunca se interpreta como aceptación: el documento queda «en validación».
 */
export interface ConfigKiai {
  habilitado: boolean;
  baseUrl: string | null;
  apiKey: string | null;
  estadosAceptados: string[];
  estadosRechazados: string[];
  timeoutMs: number;
}

const lista = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export function leerConfigKiai(env: Record<string, string | undefined> = process.env): ConfigKiai {
  const base = env.KIAI_BASE_URL?.trim().replace(/\/+$/, "") || null;
  return {
    habilitado: env.KIAI_FE_ENABLED === "true" && !!base && !!env.KIAI_API_KEY?.trim(),
    baseUrl: base,
    apiKey: env.KIAI_API_KEY?.trim() || null,
    estadosAceptados: lista(env.KIAI_ESTADOS_ACEPTADOS),
    estadosRechazados: lista(env.KIAI_ESTADOS_RECHAZADOS),
    timeoutMs: 20_000,
  };
}
