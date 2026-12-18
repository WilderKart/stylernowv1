import { datosDesdeDocumento } from "@/lib/fe/interno";
import { generarPdfComprobanteInterno } from "@/lib/fe/interno-pdf";
import { createClient } from "@/lib/supabase/server";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** GET /api/fe/interno/{id}/pdf — solo quien gestiona el negocio (RLS de fe_documento). Un id ajeno devuelve 404, sin revelar que existe. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("no encontrado", { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("no autenticado", { status: 401 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const { data: d } = await db.from("fe_documento").select("numero_interno,created_at,lineas,totales,propina,medios_pago,negocio_id,tipo").eq("id", id).eq("tipo", "COMPROBANTE_INTERNO").maybeSingle();
  if (!d) return new Response("no encontrado", { status: 404 });
  const [{ data: n }, { data: p }] = await Promise.all([db.from("negocio").select("nombre").eq("id", d.negocio_id).maybeSingle(), db.from("fe_perfil_tributario").select("nit,dv").eq("negocio_id", d.negocio_id).maybeSingle()]);
  const bytes = await generarPdfComprobanteInterno(datosDesdeDocumento(d, n?.nombre ?? "Negocio", p?.nit ? `${p.nit}${p.dv ? "-" + p.dv : ""}` : null));
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="comprobante-interno-${d.numero_interno}.pdf"`, "Cache-Control": "private, no-store" } });
}
