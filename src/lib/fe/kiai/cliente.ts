import type { ConfigKiai } from "./config";

/**
 * Cliente HTTP de KIAI. Solo endpoints que la documentación pública (https://apps.kiai.co/api/Help) describe:
 *  - POST ConValidacionPrevia/EmitirDocumento
 *  - GET  ConValidacionPrevia/ConsultarValidacion/{DoceId}
 *  - GET  Mediador/ObtenerRepresentacionVpGenericaAsync/{DoceId}
 * No se inventan rutas. Nota crédito, webhooks y creación de resoluciones NO están documentados: no se llaman (preguntas Q5–Q7).
 */
export type Transporte = typeof fetch;

export type ResultadoHttp<T> =
  | { ok: true; datos: T }
  | { ok: false; tipo: "NO_CONFIGURADO" | "TIMEOUT" | "RED" | "HTTP_4XX" | "HTTP_5XX" | "RESPUESTA_INVALIDA"; estado?: number; detalle?: string };

export interface RespuestaEmision {
  Carga?: { DoceId?: string; DoceFecha?: string; Nonce?: string };
  Envio?: { Valido?: boolean; Codigo?: string; Mensaje?: string; Zipkey?: string };
  Validaciones?: { Estado?: string; Detalle?: string; TotalErrores?: number; TrackId?: string };
  Control?: { CufeCude?: string; CodigoQr?: string; AttachedDocument?: string; B64XmlDocumento?: string };
  EmitidoKiai?: boolean;
  ReintentarEnSegundos?: number;
}

export interface Representacion { NomreArchivo?: string; Extension?: string; B64?: string; Tamano?: number }

async function llamar<T>(cfg: ConfigKiai, metodo: "GET" | "POST", ruta: string, cuerpo: unknown, transporte: Transporte): Promise<ResultadoHttp<T>> {
  if (!cfg.habilitado || !cfg.baseUrl || !cfg.apiKey) return { ok: false, tipo: "NO_CONFIGURADO" };
  try {
    const res = await transporte(`${cfg.baseUrl}/${ruta.replace(/^\/+/, "")}`, {
      method: metodo,
      headers: { "X-Api-Key": cfg.apiKey, Accept: "application/json", ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(cfg.timeoutMs),
      cache: "no-store",
    });
    if (res.status >= 500) return { ok: false, tipo: "HTTP_5XX", estado: res.status };
    // Se lee como texto: un cuerpo vacío o HTML de error nunca debe lanzar ni interpretarse como éxito.
    const texto = await res.text();
    if (res.status >= 400) return { ok: false, tipo: "HTTP_4XX", estado: res.status, detalle: texto.slice(0, 300) };
    try { return { ok: true, datos: JSON.parse(texto) as T }; } catch { return { ok: false, tipo: "RESPUESTA_INVALIDA", estado: res.status }; }
  } catch (e) {
    const nombre = (e as { name?: string })?.name;
    return { ok: false, tipo: nombre === "TimeoutError" || nombre === "AbortError" ? "TIMEOUT" : "RED" };
  }
}

export const emitirDocumento = (cfg: ConfigKiai, documento: unknown, t: Transporte = fetch) =>
  llamar<RespuestaEmision>(cfg, "POST", "ConValidacionPrevia/EmitirDocumento", documento, t);

export const consultarValidacion = (cfg: ConfigKiai, doceId: string, t: Transporte = fetch) =>
  llamar<RespuestaEmision>(cfg, "GET", `ConValidacionPrevia/ConsultarValidacion/${encodeURIComponent(doceId)}`, undefined, t);

export const obtenerRepresentacion = (cfg: ConfigKiai, doceId: string, t: Transporte = fetch) =>
  llamar<Representacion>(cfg, "GET", `Mediador/ObtenerRepresentacionVpGenericaAsync/${encodeURIComponent(doceId)}`, undefined, t);
