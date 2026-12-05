/** Entrega del documento por Resend (canal único cuando BILLING_CORREO=resend). Adjunta SOLO las copias propias verificadas. */
import type { Emision } from "./tipos";

export interface CorreoFiscal {
  para: string;
  asunto: string;
  html: string;
  adjuntos: { filename: string; content: string }[];
  claveIdempotencia: string;
}

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function redactarCorreoFiscal(d: { id: string; cufe: string }, e: Emision, archivos: { pdf: Buffer; xml: Buffer; extensionXml?: "xml" | "zip" }, intento: number, solicitud = 0): CorreoFiscal {
  const numero = `${e.prefijo}${e.numero}`;
  const clase = e.tipo === "FACTURA" ? "Factura electrónica" : "Nota crédito electrónica";
  const total = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(e.totales.total);
  return {
    para: e.adquirente.email,
    asunto: `${clase} ${numero} de ${e.emisor.razon_social}`,
    html:
      `<h2>${clase} ${escapar(numero)}</h2>` +
      `<p>Emisor: <strong>${escapar(e.emisor.razon_social)}</strong> (NIT ${escapar(e.emisor.nit)}-${escapar(e.emisor.dv)}), operador de StylerNow.</p>` +
      `<p>Adquirente: ${escapar(e.adquirente.razon_social)}<br>Concepto: ${escapar(e.lineas[0]?.descripcion ?? "")}<br>Valor: ${escapar(total)}<br>Fecha: ${escapar(e.fecha)}</p>` +
      `<p>${e.tipo === "FACTURA" ? "CUFE" : "CUDE"}: <code>${escapar(d.cufe)}</code></p>` +
      `<p>Adjuntamos la representación gráfica (PDF) y el archivo XML.</p>`,
    adjuntos: [
      { filename: `${numero}.pdf`, content: archivos.pdf.toString("base64") },
      { filename: `${numero}.${archivos.extensionXml ?? "xml"}`, content: archivos.xml.toString("base64") },
    ],
    // Un reenvío pedido por una persona es una solicitud nueva: no puede quedar absorbido por la clave del envío anterior.
    claveIdempotencia: `fiscal-${d.id}-${solicitud}-${intento}`,
  };
}

export async function enviarPorResend(c: CorreoFiscal, remitente: string, apiKey: string, transporte: typeof fetch = fetch): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const res = await transporte("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": c.claveIdempotencia },
      body: JSON.stringify({ from: remitente, to: c.para, subject: c.asunto, html: c.html, attachments: c.adjuntos }),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await res.json().catch(() => null)) as { id?: string; name?: string } | null;
    if (!res.ok || !j?.id) return { ok: false, error: `RESEND_${res.status}_${j?.name ?? "SIN_ID"}` };
    return { ok: true, id: j.id };
  } catch {
    return { ok: false, error: "RESEND_SIN_RESPUESTA" };
  }
}
