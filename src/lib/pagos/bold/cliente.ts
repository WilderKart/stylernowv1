import "server-only";

/**
 * Cliente mínimo de la API Link de Pagos de Bold.
 *
 * La URL base es una constante: pasar de pruebas a producción se hace SOLO cambiando `BOLD_API_KEY` y
 * `BOLD_SECRET_KEY` (la llave de pruebas y la de producción comparten el mismo host). El ambiente real de cada
 * enlace lo informa Bold (`is_sandbox`) y se guarda por transacción; no existe ninguna variable que lo declare.
 *
 * Nunca se registran ni se devuelven las llaves ni el cuerpo completo de las respuestas.
 */

export const BOLD_API_BASE = "https://integrations.api.bold.co";

export type EstadoEnlaceBold = "ACTIVE" | "PROCESSING" | "PAID" | "REJECTED" | "CANCELLED" | "EXPIRED";
const ESTADOS: ReadonlySet<string> = new Set(["ACTIVE", "PROCESSING", "PAID", "REJECTED", "CANCELLED", "EXPIRED"]);

export class ErrorBold extends Error {
  constructor(
    readonly codigo: string,
    readonly status: number | null = null
  ) {
    super(codigo);
  }
}

export class BoldNoConfigurado extends ErrorBold {
  constructor() {
    super("BOLD_NO_CONFIGURADO");
  }
}

export function llaveIdentidadBold(env: Record<string, string | undefined> = process.env): string {
  const k = (env.BOLD_API_KEY ?? "").trim();
  if (!k) throw new BoldNoConfigurado();
  return k;
}

export function llaveSecretaBold(env: Record<string, string | undefined> = process.env): string | null {
  const k = (env.BOLD_SECRET_KEY ?? "").trim();
  return k || null;
}

export function boldConfigurado(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean((env.BOLD_API_KEY ?? "").trim());
}

export interface EnlaceBold {
  id: string;
  estado: EstadoEnlaceBold;
  /** Ambiente según Bold. `null` = no se pudo verificar (nunca se asume). */
  esSandbox: boolean | null;
  total: number | null;
  moneda: string | null;
  medioPago: string | null;
  idTransaccion: string | null;
  idComercio: string | null;
}

export interface EnlaceCreado {
  id: string;
  url: string;
}

const LINK = /^[A-Za-z0-9_-]{4,80}$/;
const URL_CHECKOUT = /^https:\/\/checkout\.bold\.co\/[A-Za-z0-9_/-]+$/;
const TIMEOUT_MS = 10_000;

async function llamar(metodo: "GET" | "POST", ruta: string, cuerpo?: unknown): Promise<unknown> {
  const llave = llaveIdentidadBold();
  let res: Response;
  try {
    res = await fetch(`${BOLD_API_BASE}${ruta}`, {
      method: metodo,
      headers: { Authorization: `x-api-key ${llave}`, "Content-Type": "application/json", Accept: "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    throw new ErrorBold("BOLD_SIN_RESPUESTA");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new ErrorBold(res.status === 401 || res.status === 403 ? "BOLD_LLAVE_RECHAZADA" : `BOLD_HTTP_${res.status}`, res.status);
  return json;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const numero = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Medios de pago habilitados para la cuenta (GET /online/link/v1/payment_methods). */
export async function listarMediosPagoBold(): Promise<string[]> {
  const r = objeto(await llamar("GET", "/online/link/v1/payment_methods"));
  const p = objeto(r.payload);
  const medios = objeto(p.payment_methods);
  return Object.keys(medios).filter((k) => objeto(medios[k]).enabled !== false);
}

export interface DatosEnlace {
  /** Monto total en COP, entero. */
  monto: number;
  descripcion: string;
  urlRetorno: string | null;
  emailPagador?: string | null;
}

/** Crea un enlace de monto cerrado (POST /online/link/v1). El monto sale del cobro guardado en la base. */
export async function crearEnlaceBold(d: DatosEnlace): Promise<EnlaceCreado> {
  if (!Number.isInteger(d.monto) || d.monto <= 0) throw new ErrorBold("BOLD_MONTO_INVALIDO");
  const cuerpo: Record<string, unknown> = {
    amount_type: "CLOSE",
    amount: { currency: "COP", total_amount: d.monto, tip_amount: 0 },
    description: d.descripcion.slice(0, 100),
    // Sin expiration_date: la unidad (ms/ns) está ambigua en la documentación. La vigencia la controla StylerNow.
  };
  if (d.urlRetorno?.startsWith("https://")) cuerpo.callback_url = d.urlRetorno;
  if (d.emailPagador) cuerpo.payer_email = d.emailPagador;
  const r = objeto(await llamar("POST", "/online/link/v1", cuerpo));
  const p = objeto(r.payload);
  const id = texto(p.payment_link);
  const url = texto(p.url);
  if (!id || !LINK.test(id) || !url || !URL_CHECKOUT.test(url)) throw new ErrorBold("BOLD_RESPUESTA_INVALIDA");
  return { id, url };
}

/** Consulta autenticada del enlace (GET /online/link/v1/{id}). Es la única fuente de verdad del estado y del ambiente. */
export async function obtenerEnlaceBold(id: string): Promise<EnlaceBold> {
  if (!LINK.test(id)) throw new ErrorBold("BOLD_ID_INVALIDO");
  const r = objeto(await llamar("GET", `/online/link/v1/${encodeURIComponent(id)}`));
  const p = objeto(r.payload ?? r);
  const estadoCrudo = (texto(p.status) ?? "").toUpperCase();
  if (!ESTADOS.has(estadoCrudo)) throw new ErrorBold("BOLD_ESTADO_DESCONOCIDO");
  const total = numero(p.total) ?? numero(objeto(p.amount).total_amount) ?? numero(p.total_amount);
  return {
    id: texto(p.id) ?? texto(p.payment_link) ?? id,
    estado: estadoCrudo as EstadoEnlaceBold,
    esSandbox: typeof p.is_sandbox === "boolean" ? p.is_sandbox : null,
    total,
    moneda: texto(p.currency) ?? texto(objeto(p.amount).currency) ?? null,
    medioPago: texto(p.payment_method) ?? texto(p.payment_method_type),
    idTransaccion: texto(p.transaction_id) ?? texto(p.payment_id),
    idComercio: texto(p.merchant_id),
  };
}
