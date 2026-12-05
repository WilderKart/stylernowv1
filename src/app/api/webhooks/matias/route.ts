import { rpcFiscal } from "@/lib/facturacion/repositorio";
import { firmaMatiasValida } from "@/lib/facturacion/webhooks";
import type { NextRequest } from "next/server";

/**
 * Avisos de MATIAS. Zero Trust: firma sobre el cuerpo crudo, deduplicación por X-Webhook-Id y NINGÚN cambio de estado a partir
 * del contenido: el aviso solo adelanta la consulta autenticada al proveedor.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const crudo = await request.text();
  if (crudo.length > 200_000) return new Response("demasiado grande", { status: 413 });
  const secreto = process.env.MATIAS_WEBHOOK_SECRET;
  if (!secreto?.trim()) return new Response("webhook no configurado", { status: 503 });
  if (!firmaMatiasValida(crudo, request.headers.get("x-webhook-signature"), secreto)) return new Response("firma inválida", { status: 401 });

  const id = (request.headers.get("x-webhook-id") ?? "").slice(0, 200);
  if (!id) return new Response("falta identificador", { status: 400 });
  let evento: { type?: string; data?: { uuid?: string; cufe?: string; document?: { uuid?: string } } };
  try {
    evento = JSON.parse(crudo);
  } catch {
    return new Response("cuerpo inválido", { status: 400 });
  }
  try {
    const nuevo = await rpcFiscal<boolean>("webhook_registrar", { p_proveedor: "MATIAS", p_request_id: id, p_data_id: null, p_topico: String(evento.type ?? "").slice(0, 60), p_conexion_id: null });
    if (nuevo === false) return Response.json({ recibido: true, duplicado: true });
    let avisados = 0;
    for (const clave of [evento.data?.cufe, evento.data?.uuid, evento.data?.document?.uuid]) {
      if (typeof clave === "string") avisados += await rpcFiscal<number>("fiscal_avisar", { p_clave: clave });
    }
    await rpcFiscal("webhook_registrar_resultado", { p_proveedor: "MATIAS", p_request_id: id, p_procesado: true, p_resultado: `AVISADOS:${avisados}`, p_firma: "VALIDA" });
    return Response.json({ recibido: true });
  } catch (e) {
    console.error("[webhook matias] no se pudo registrar", e instanceof Error ? e.message : e);
    return new Response("error", { status: 500 }); // el proveedor reintenta
  }
}
