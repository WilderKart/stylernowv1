import "server-only";
import { REMITENTE_CORREO } from "@/lib/correo/remitente";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Correos de la facturación electrónica por barbería (migración 246).
 *  · Factura aceptada → cliente final, automático (una sola vez por documento) y reenvíos manuales del mismo documento.
 *  · Alertas del SuperAdmin → destinatarios configurados.
 * Solo se envían documentos ACEPTADOS (la base ya filtra con fe_correo_encolar_aceptadas). Nunca se registra la clave de Resend
 * ni el contenido del correo en los logs.
 */
type Transporte = typeof fetch;

const escapar = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const cop = (n: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);

export interface DatosCorreoFactura {
  numero: string;
  emisor: { razon_social: string; nit: string; dv?: string | null; correo_contacto?: string | null };
  comprador: { razon_social?: string };
  total: number;
  fecha: string;
  cufe: string;
  pdfB64?: string | null;
  xmlB64?: string | null;
}

export interface CorreoSaliente { para: string; asunto: string; html: string; adjuntos: { filename: string; content: string }[] }

/** Texto y adjuntos del correo de una factura aceptada. Sin PDF/XML de KIAI el correo se envía igual, con CUFE y datos (nunca inventa archivos). */
export function construirCorreoFactura(d: DatosCorreoFactura, destinatario: string): CorreoSaliente {
  const adjuntos: CorreoSaliente["adjuntos"] = [];
  if (d.pdfB64) adjuntos.push({ filename: `${d.numero}.pdf`, content: d.pdfB64 });
  if (d.xmlB64) adjuntos.push({ filename: `${d.numero}.xml`, content: d.xmlB64 });
  const nit = d.emisor.dv ? `${d.emisor.nit}-${d.emisor.dv}` : d.emisor.nit;
  return {
    para: destinatario,
    asunto: `Factura electrónica ${d.numero} de ${d.emisor.razon_social}`,
    html:
      `<h2>Factura electrónica ${escapar(d.numero)}</h2>` +
      `<p>Emisor: <strong>${escapar(d.emisor.razon_social)}</strong> (NIT ${escapar(nit)}). La factura la emite la barbería con su propio NIT; ` +
      `StylerNow es la plataforma que la gestionó y KIAI el proveedor tecnológico.</p>` +
      `<p>Para: ${escapar(d.comprador.razon_social ?? "")}<br>Fecha: ${escapar(d.fecha)}<br>Valor: ${escapar(cop(d.total))}</p>` +
      `<p>CUFE: <code>${escapar(d.cufe)}</code></p>` +
      (adjuntos.length ? `<p>Adjuntamos los archivos de la factura.</p>` : `<p>Pídele a la barbería la representación gráfica si la necesitas.</p>`) +
      (d.emisor.correo_contacto ? `<p>Consultas: ${escapar(d.emisor.correo_contacto)}</p>` : ""),
    adjuntos,
  };
}

async function enviarResend(c: CorreoSaliente, claveIdempotencia: string, t: Transporte): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const llave = process.env.RESEND_API_KEY?.trim();
  if (!llave) return { ok: false, error: "RESEND_NO_CONFIGURADO" };
  try {
    const res = await t("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${llave}`, "Content-Type": "application/json", "Idempotency-Key": claveIdempotencia },
      body: JSON.stringify({ from: REMITENTE_CORREO, to: c.para, subject: c.asunto, html: c.html, ...(c.adjuntos.length ? { attachments: c.adjuntos } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await res.json().catch(() => null)) as { id?: string; name?: string } | null;
    if (!res.ok || !j?.id) return { ok: false, error: `RESEND_${res.status}_${j?.name ?? "SIN_ID"}` };
    return { ok: true, id: j.id };
  } catch {
    return { ok: false, error: "RESEND_SIN_RESPUESTA" };
  }
}

export interface ResumenCorreos { encolados: number; enviados: number; fallidos: number }

export async function procesarCorreosFactura(transporte: Transporte = fetch, limite = 10): Promise<ResumenCorreos> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createAdminClient() as any;
  const r: ResumenCorreos = { encolados: 0, enviados: 0, fallidos: 0 };
  const { data: n } = await db.rpc("fe_correo_encolar_aceptadas");
  r.encolados = typeof n === "number" ? n : 0;
  const { data: tomados } = await db.rpc("fe_correo_tomar", { p_limite: limite });
  for (const { correo_id: id } of (tomados ?? []) as Array<{ correo_id: string }>) {
    const { data: c } = await db.from("fe_correo").select("id, documento_id, destinatario, intentos").eq("id", id).single();
    if (!c) continue;
    const { data: doc } = await db.from("fe_documento").select("id, negocio_id, prefijo, consecutivo, cufe, comprador, totales, aceptada_at, estado").eq("id", c.documento_id).single();
    if (!doc || doc.estado !== "ACEPTADA" || !doc.cufe) {
      await db.rpc("fe_correo_resultado", { p_correo_id: id, p_ok: false, p_error: "DOCUMENTO_NO_ACEPTADO" });
      r.fallidos++;
      continue;
    }
    const [{ data: perfil }, { data: payload }] = await Promise.all([
      db.from("fe_perfil_tributario").select("razon_social, nit, dv, email").eq("negocio_id", doc.negocio_id).maybeSingle(),
      db.from("fe_documento_payload").select("respuesta, representacion_b64").eq("documento_id", doc.id).maybeSingle(),
    ]);
    const control = (payload?.respuesta as { Control?: { B64XmlDocumento?: string } } | null)?.Control;
    const correo = construirCorreoFactura(
      {
        numero: `${doc.prefijo ?? ""}${doc.consecutivo ?? ""}`,
        emisor: { razon_social: perfil?.razon_social ?? "Barbería", nit: perfil?.nit ?? "", dv: perfil?.dv, correo_contacto: perfil?.email },
        comprador: doc.comprador ?? {},
        total: Number(doc.totales?.total ?? 0),
        fecha: new Date(doc.aceptada_at ?? Date.now()).toLocaleDateString("es-CO"),
        cufe: doc.cufe,
        pdfB64: payload?.representacion_b64 ?? null,
        xmlB64: control?.B64XmlDocumento ?? null,
      },
      c.destinatario
    );
    const res = await enviarResend(correo, `fe-correo-${id}-${c.intentos}`, transporte);
    await db.rpc("fe_correo_resultado", { p_correo_id: id, p_ok: res.ok, p_proveedor_id: res.ok ? res.id : null, p_error: res.ok ? null : res.error });
    if (res.ok) r.enviados++; else r.fallidos++;
  }
  return r;
}

/** Envía por correo las alertas nuevas a los destinatarios configurados por el SuperAdmin. Si no hay destinatarios solo quedan en el panel. */
export async function notificarAlertas(transporte: Transporte = fetch): Promise<{ enviadas: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createAdminClient() as any;
  const { data: cfg } = await db.from("fe_config").select("alerta_correos").eq("id", true).maybeSingle();
  const destinos = ((cfg?.alerta_correos ?? []) as string[]).filter(Boolean);
  if (destinos.length === 0) return { enviadas: 0 };
  const { data: alertas } = await db.rpc("fe_alertas_por_notificar");
  const lista = (alertas ?? []) as Array<{ id: string; severidad: string; titulo: string; ocurrencias: number; negocio: string | null }>;
  if (lista.length === 0) return { enviadas: 0 };
  const filas = lista.map((a) => `<li><strong>[${escapar(a.severidad)}]</strong> ${escapar(a.titulo)}${a.negocio ? ` — ${escapar(a.negocio)}` : ""}${a.ocurrencias > 1 ? ` (${a.ocurrencias} veces)` : ""}</li>`).join("");
  let ok = false;
  for (const para of destinos) {
    const res = await enviarResend(
      { para, asunto: `Alertas de facturación electrónica (${lista.length})`, html: `<h2>Alertas de facturación electrónica</h2><ul>${filas}</ul><p>Revísalas en el panel de administración (KIAI).</p>`, adjuntos: [] },
      `fe-alertas-${lista.map((a) => a.id).join("").slice(0, 60)}-${para}`,
      transporte
    );
    ok = ok || res.ok;
  }
  // Si ningún destinatario recibió el aviso, se reintenta en el siguiente ciclo (siguen visibles en el panel).
  if (ok) await db.rpc("fe_alertas_marcar_notificadas", { p_ids: lista.map((a) => a.id) });
  return { enviadas: ok ? lista.length : 0 };
}
