/** Petición con límite de tiempo. Un fallo de red o un corte NO dice si el proveedor recibió el envío. */
export interface RespuestaHttp {
  status: number;
  json: unknown;
  texto: string;
  bytes: Buffer;
  reintentarEnSeg?: number;
}

export type Transporte = typeof fetch;

export async function pedir(transporte: Transporte, url: string, init: RequestInit, timeoutMs = 25_000): Promise<RespuestaHttp> {
  const res = await transporte(url, { ...init, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const texto = bytes.toString("utf8");
  let json: unknown = null;
  try {
    json = JSON.parse(texto);
  } catch {
    /* respuesta binaria o no JSON */
  }
  const espera = Number(res.headers.get("retry-after"));
  return { status: res.status, json, texto, bytes, reintentarEnSeg: Number.isFinite(espera) && espera > 0 ? Math.min(espera, 3600) : undefined };
}

export type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
export const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Copia para auditoría sin blobs en base64, credenciales ni cadenas desmedidas. */
export function resumirRespuesta(v: unknown, profundidad = 0): unknown {
  if (typeof v === "string") return v.length > 600 ? `[omitido ${v.length} caracteres]` : v;
  if (!v || typeof v !== "object") return v;
  if (profundidad > 5) return "[omitido]";
  if (Array.isArray(v)) return v.slice(0, 30).map((x) => resumirRespuesta(x, profundidad + 1));
  return Object.fromEntries(
    Object.entries(v as Obj)
      .filter(([k]) => !/token|authorization|password|secret|base64|^data$|XmlBase64Bytes|XmlBytes/i.test(k) || (k === "data" && typeof (v as Obj)[k] === "object"))
      .map(([k, x]) => [k, resumirRespuesta(x, profundidad + 1)]),
  );
}

export const dinero = (n: number) => n.toFixed(2);

export function base64ABuffer(v: unknown): Buffer | undefined {
  const s = texto(v);
  if (!s || !/^[A-Za-z0-9+/=\r\n]+$/.test(s)) return undefined;
  const b = Buffer.from(s, "base64");
  return b.length > 0 ? b : undefined;
}
