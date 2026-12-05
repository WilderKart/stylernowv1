import type { EntornoFiscal, NombreProveedor } from "./tipos";

/**
 * Configuración fiscal, decidida SOLO en el servidor. Todo apagado por defecto.
 *  - BILLING_PROVIDER = matias | yabi (vacío = no se emite). Nunca hay cambio automático entre proveedores.
 *  - BILLING_ENTORNO  = sandbox (defecto) | produccion. "produccion" exige además VERCEL_ENV=production y
 *    BILLING_PRODUCCION_AUTORIZADA=si (autorización expresa del propietario para emitir con valor tributario).
 *  - BILLING_CORREO   = ninguno (defecto) | resend | proveedor. UN solo canal principal por documento.
 */
export type CanalCorreo = "ninguno" | "resend" | "proveedor";

export type ConfigFacturacion =
  | { activa: false; motivo: string }
  | {
      activa: true;
      proveedor: NombreProveedor;
      entorno: EntornoFiscal;
      correo: CanalCorreo;
      matias?: { url: string; token: string };
      yabi?: { url: string; token: string; unidadOrganizacional: string };
    };

type Env = Record<string, string | undefined>;

function urlHttps(valor: string | undefined): string | null {
  try {
    const u = new URL((valor ?? "").trim());
    return u.protocol === "https:" ? u.toString().replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

export function configFacturacion(env: Env = process.env): ConfigFacturacion {
  const nombre = (env.BILLING_PROVIDER ?? "").trim().toLowerCase();
  if (!nombre) return { activa: false, motivo: "BILLING_PROVIDER_SIN_DEFINIR" };
  if (nombre !== "matias" && nombre !== "yabi") return { activa: false, motivo: "BILLING_PROVIDER_INVALIDO" };

  const pedido = (env.BILLING_ENTORNO ?? "sandbox").trim().toLowerCase();
  if (pedido !== "sandbox" && pedido !== "produccion") return { activa: false, motivo: "BILLING_ENTORNO_INVALIDO" };
  if (pedido === "produccion" && (env.VERCEL_ENV !== "production" || (env.BILLING_PRODUCCION_AUTORIZADA ?? "").trim().toLowerCase() !== "si")) {
    return { activa: false, motivo: "PRODUCCION_NO_AUTORIZADA" };
  }
  const entorno: EntornoFiscal = pedido === "produccion" ? "PRODUCCION" : "SANDBOX";

  const canal = (env.BILLING_CORREO ?? "ninguno").trim().toLowerCase();
  if (canal !== "ninguno" && canal !== "resend" && canal !== "proveedor") return { activa: false, motivo: "BILLING_CORREO_INVALIDO" };

  if (nombre === "matias") {
    const url = urlHttps(env.MATIAS_API_URL);
    const token = env.MATIAS_API_TOKEN?.trim();
    if (!url || !token) return { activa: false, motivo: "FALTAN_CREDENCIALES_MATIAS" };
    const esSandbox = new URL(url).hostname.startsWith("sandbox");
    if ((entorno === "PRODUCCION") === esSandbox) return { activa: false, motivo: "URL_DE_MATIAS_NO_CORRESPONDE_AL_ENTORNO" };
    return { activa: true, proveedor: "matias", entorno, correo: canal, matias: { url, token } };
  }
  const url = urlHttps(env.YABI_API_URL);
  const token = env.YABI_API_TOKEN?.trim();
  const unidad = env.YABI_UNIDAD_ORGANIZACIONAL?.trim();
  if (!url || !token || !unidad) return { activa: false, motivo: "FALTAN_CREDENCIALES_YABI" };
  // La URL de Yabi no delata su entorno: se declara aparte y debe coincidir. Sin declaración, no se activa.
  if ((env.YABI_API_ENTORNO ?? "").trim().toLowerCase() !== pedido) return { activa: false, motivo: "URL_DE_YABI_NO_CORRESPONDE_AL_ENTORNO" };
  return { activa: true, proveedor: "yabi", entorno, correo: canal, yabi: { url, token, unidadOrganizacional: unidad } };
}
