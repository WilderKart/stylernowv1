import { rpcFiscal } from "@/lib/facturacion/repositorio";
import { firmaResendValida } from "@/lib/facturacion/webhooks";
import type { NextRequest } from "next/server";

/** Estado de entrega del correo fiscal. "Entregado" solo se marca con este aviso firmado, nunca al aceptar el envío. */
export const dynamic = "force-dynamic";

const ESTADOS: Record<string, "ENTREGADO" | "REBOTADO"> = { "email.delivered": "ENTREGADO", "email.bounced": "REBOTADO", "email.complained": "REBOTADO" };

export async function POST(request: NextRequest) {
  const crudo = await request.text();
  if (crudo.length > 100_000) return new Response("demasiado grande", { status: 413 });
  const secreto = process.env.RESEND_WEBHOOK_SECRET;
  if (!secreto?.trim()) return new Response("webhook no configurado", { status: 503 });
  const valida = firmaResendValida(
    crudo,
    { id: request.headers.get("svix-id"), ts: request.headers.get("svix-timestamp"), firma: request.headers.get("svix-signature") },
    secreto,
  );
  if (!valida) return new Response("firma inválida", { status: 401 });
  let evento: { type?: string; data?: { email_id?: string } };
  try {
    evento = JSON.parse(crudo);
  } catch {
    return new Response("cuerpo inválido", { status: 400 });
  }
  const estado = ESTADOS[evento.type ?? ""];
  if (!estado || typeof evento.data?.email_id !== "string") return Response.json({ recibido: true, ignorado: true });
  try {
    // Idempotente por naturaleza: repetir el aviso no cambia nada.
    await rpcFiscal("fiscal_correo_evento", { p_correo_id: evento.data.email_id.slice(0, 120), p_estado: estado });
    return Response.json({ recibido: true });
  } catch (e) {
    console.error("[webhook resend] no se pudo registrar", e instanceof Error ? e.message : e);
    return new Response("error", { status: 500 });
  }
}
