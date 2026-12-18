import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/fe/documento/{id}/pdf — PDF de una factura ACEPTADA, tal como lo devolvió KIAI. El permiso se decide con RLS sobre
 * fe_documento (usuario autenticado); solo después se lee la representación guardada con el cliente de servicio.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("no encontrado", { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("no autenticado", { status: 401 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: d } = await (supabase as any).from("fe_documento").select("id,estado,prefijo,consecutivo,tipo").eq("id", id).eq("tipo", "FACTURA").maybeSingle();
  if (!d || d.estado !== "ACEPTADA") return new Response("no disponible", { status: 404 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: p } = await (createAdminClient() as any).from("fe_documento_payload").select("representacion_b64").eq("documento_id", id).maybeSingle();
  if (!p?.representacion_b64) return new Response("La representación gráfica aún no está disponible.", { status: 404 });
  return new Response(Buffer.from(p.representacion_b64, "base64"), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="factura-${d.prefijo ?? ""}${d.consecutivo ?? id}.pdf"`, "Cache-Control": "private, no-store" } });
}
