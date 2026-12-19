import "server-only";

/**
 * Cliente mínimo de la API de Wompi (Colombia). Cada llamada usa las llaves de UNA barbería; nunca hay llaves globales.
 * Base: sandbox → https://sandbox.wompi.co/v1 ; producción → https://production.wompi.co/v1 (decidido por el prefijo de la llave pública).
 */

export type EntornoWompi = "SANDBOX" | "PRODUCCION";

export const entornoDeLlavePublica = (pub: string): EntornoWompi | null =>
  /^pub_test_[A-Za-z0-9]+$/.test(pub) ? "SANDBOX" : /^pub_prod_[A-Za-z0-9]+$/.test(pub) ? "PRODUCCION" : null;

const BASE: Record<EntornoWompi, string> = { SANDBOX: "https://sandbox.wompi.co/v1", PRODUCCION: "https://production.wompi.co/v1" };
/** Solo para pruebas locales con un Wompi simulado: jamás se honra en el despliegue de producción (las llaves privadas no viajan a otro host). */
const baseDe = (e: EntornoWompi) => (process.env.VERCEL_ENV !== "production" && process.env.WOMPI_BASE_URL_PRUEBAS) || BASE[e];
export const CHECKOUT_WOMPI = "https://checkout.wompi.co/p/";

/**
 * Un despliegue de producción solo acepta llaves de producción: una llave de pruebas nunca confirma reservas reales.
 * Excepción controlada para ensayar con el sandbox de Wompi en producción: los negocios listados en `WOMPI_SANDBOX_NEGOCIOS`
 * (ids separados por coma, solo los del propietario de la plataforma). Vaciar la variable la cierra de inmediato.
 */
export function entornoPermitido(entorno: EntornoWompi, negocioId?: string | null, env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV !== "production" || entorno === "PRODUCCION") return true;
  const lista = (env.WOMPI_SANDBOX_NEGOCIOS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !!negocioId && lista.includes(negocioId.toLowerCase());
}

export interface TransaccionWompi {
  id: string;
  reference: string;
  status: "PENDING" | "APPROVED" | "DECLINED" | "VOIDED" | "ERROR" | string;
  amount_in_cents: number;
  currency: string;
  payment_method_type?: string | null;
  status_message?: string | null;
}

export class ErrorWompi extends Error {
  constructor(public readonly codigo: string, public readonly http?: number) { super(codigo); }
}

async function pedir(entorno: EntornoWompi, ruta: string, bearer?: string): Promise<{ http: number; json: unknown }> {
  const r = await fetch(`${baseDe(entorno)}${ruta}`, {
    headers: { Accept: "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  }).catch(() => { throw new ErrorWompi("WOMPI_SIN_RESPUESTA"); });
  const json = await r.json().catch(() => null);
  return { http: r.status, json };
}

/** Consulta la transacción en Wompi con la llave PRIVADA de la barbería. La verdad del estado es esta, no lo que diga el navegador ni el webhook. */
export async function consultarTransaccion(entorno: EntornoWompi, llavePrivada: string, id: string): Promise<TransaccionWompi> {
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(id)) throw new ErrorWompi("TRANSACCION_INVALIDA");
  const { http, json } = await pedir(entorno, `/transactions/${encodeURIComponent(id)}`, llavePrivada);
  if (http === 401 || http === 403) throw new ErrorWompi("WOMPI_LLAVE_PRIVADA_RECHAZADA", http);
  if (http === 404) throw new ErrorWompi("WOMPI_TRANSACCION_NO_ENCONTRADA", http);
  const data = (json as { data?: TransaccionWompi } | null)?.data;
  if (http !== 200 || !data?.id) throw new ErrorWompi("WOMPI_RESPUESTA_INVALIDA", http);
  return data;
}

/** Busca por referencia (la del intento) con la llave PRIVADA; devuelve la transacción más reciente o null si aún no hay ninguna. */
export async function consultarPorReferencia(entorno: EntornoWompi, llavePrivada: string, referencia: string): Promise<TransaccionWompi | null> {
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(referencia)) throw new ErrorWompi("REFERENCIA_INVALIDA");
  const { http, json } = await pedir(entorno, `/transactions?reference=${encodeURIComponent(referencia)}`, llavePrivada);
  if (http === 401 || http === 403) throw new ErrorWompi("WOMPI_LLAVE_PRIVADA_RECHAZADA", http);
  const lista = (json as { data?: TransaccionWompi[] } | null)?.data;
  if (http !== 200 || !Array.isArray(lista)) throw new ErrorWompi("WOMPI_RESPUESTA_INVALIDA", http);
  return lista.find((t) => t.reference === referencia) ?? null;
}

export interface ResultadoPrueba { ok: boolean; mensaje: string }

/**
 * «Probar conexión»: valida contra Wompi lo que Wompi permite validar.
 *  - Llave pública: GET /merchants/{pub} debe devolver el comercio (si no existe, 404).
 *  - Llave privada: GET /transactions?reference=… responde 200 (lista vacía) con una llave válida y 401 con una inválida. OJO: consultar una
 *    transacción inexistente NO sirve para esto (verificado en el sandbox real: responde 404 aunque la llave sea falsa).
 * Los secretos de integridad y de eventos NO se pueden validar a distancia: el de eventos queda comprobado con el primer webhook firmado.
 */
export async function probarCredenciales(llavePublica: string, llavePrivada: string, negocioId?: string | null): Promise<ResultadoPrueba> {
  const entorno = entornoDeLlavePublica(llavePublica);
  if (!entorno) return { ok: false, mensaje: "La llave pública debe empezar por pub_test_ o pub_prod_." };
  if (!entornoPermitido(entorno, negocioId)) return { ok: false, mensaje: "Esta es una llave de pruebas y aquí solo se aceptan llaves de producción." };
  if (!llavePrivada.startsWith(entorno === "SANDBOX" ? "prv_test_" : "prv_prod_")) return { ok: false, mensaje: "La llave privada no corresponde al mismo ambiente que la pública." };
  try {
    const comercio = await pedir(entorno, `/merchants/${encodeURIComponent(llavePublica)}`);
    const data = (comercio.json as { data?: { name?: string; presigned_acceptance?: unknown } } | null)?.data;
    if (comercio.http !== 200 || !data) return { ok: false, mensaje: "Wompi no reconoce esa llave pública." };
    const privada = await pedir(entorno, "/transactions?reference=SN-PRUEBA-DE-CONEXION", llavePrivada);
    if (privada.http === 401 || privada.http === 403) return { ok: false, mensaje: "Wompi rechazó la llave privada." };
    if (privada.http !== 200) return { ok: false, mensaje: "Wompi no respondió bien. Intenta de nuevo en unos minutos." };
    return { ok: true, mensaje: `Conexión válida${data.name ? ` con ${data.name}` : ""}.` };
  } catch {
    return { ok: false, mensaje: "No pudimos comunicarnos con Wompi. Intenta de nuevo." };
  }
}
