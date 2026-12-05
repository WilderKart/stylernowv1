/** Verificación de avisos entrantes sobre el CUERPO CRUDO, en tiempo constante. */
import { createHmac, timingSafeEqual } from "node:crypto";

function iguales(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** MATIAS: HMAC-SHA256 hexadecimal del cuerpo en X-Webhook-Signature (la firma no cubre la marca de tiempo: se deduplica por id). */
export function firmaMatiasValida(cuerpoCrudo: string, firma: string | null, secreto: string | undefined): boolean {
  const s = secreto?.trim();
  if (!s || !firma) return false;
  return iguales(createHmac("sha256", s).update(cuerpoCrudo, "utf8").digest("hex"), firma.trim().toLowerCase());
}

/** Resend (firma estilo Svix): base64(HMAC-SHA256(`id.ts.cuerpo`)) con la clave `whsec_…`; ventana de 5 minutos. */
export function firmaResendValida(
  cuerpoCrudo: string,
  cabeceras: { id: string | null; ts: string | null; firma: string | null },
  secreto: string | undefined,
  ahoraMs = Date.now(),
): boolean {
  const s = secreto?.trim();
  const { id, ts, firma } = cabeceras;
  if (!s || !id || !ts || !firma || !/^\d{1,12}$/.test(ts) || Math.abs(ahoraMs / 1000 - Number(ts)) > 300) return false;
  const clave = Buffer.from(s.replace(/^whsec_/, ""), "base64");
  if (clave.length === 0) return false;
  const esperada = createHmac("sha256", clave).update(`${id}.${ts}.${cuerpoCrudo}`).digest("base64");
  return firma.split(" ").some((parte) => {
    const [version, valor] = parte.split(",");
    return version === "v1" && !!valor && iguales(valor, esperada);
  });
}
