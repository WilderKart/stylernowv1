import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** GET /api/fe/documento/{id}/xml — XML de una factura ACEPTADA tal como lo devolvió KIAI. Permiso por RLS; el archivo se lee después con el cliente de servicio. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("no encontrado", { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("no autenticado", { status: 401 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: d } = await (supabase as any).from("fe_documento").select("id,estado,prefijo,consecutivo").eq("id", id).eq("tipo", "FACTURA").maybeSingle();
  if (!d || d.estado !== "ACEPTADA") return new Response("no disponible", { status: 404 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: p } = await (createAdminClient() as any).from("fe_documento_payload").select("respuesta").eq("documento_id", id).maybeSingle();
  const b64 = (p?.respuesta as { Control?: { B64XmlDocumento?: string } } | null)?.Control?.B64XmlDocumento;
  if (!b64) return new Response("El XML aún no está disponible.", { status: 404 });
  return new Response(Buffer.from(b64, "base64"), { headers: { "Content-Type": "application/xml", "Content-Disposition": `attachment; filename="factura-${d.prefijo ?? ""}${d.consecutivo ?? id}.xml"`, "Cache-Control": "private, no-store" } });
}
