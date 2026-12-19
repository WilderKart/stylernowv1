import { createAdminClient } from "@/lib/supabase/admin";
import { leerCredenciales } from "@/lib/pagos/wompi/credenciales";
import { verificarEvento, type EventoWompi } from "@/lib/pagos/wompi/firma";
import { sincronizarWompi } from "@/lib/pagos/wompi/servicio";

/**
 * POST /api/webhooks/wompi/{slug} — URL de eventos de CADA barbería (se pega en su panel de Wompi).
 *
 * Multi-tenant: la barbería sale de la RUTA (nunca del cuerpo); el checksum se valida con el secreto de eventos de ESA barbería.
 * El cuerpo no se usa para decidir el estado: tras validar la firma se consulta la transacción a Wompi con la llave privada de la
 * barbería y la referencia debe ser un intento de un pago de esa misma barbería.
 *   404 barbería sin Wompi · 400 cuerpo inválido · 401 firma inválida · 200 evento ignorado o aplicado · 500 error (Wompi reintenta).
 */
export const maxDuration = 30;

export async function POST(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return new Response("not found", { status: 404 });

  const crudo = await request.text();
  if (crudo.length > 100_000) return new Response("too large", { status: 413 });
  let evento: EventoWompi;
  try { evento = JSON.parse(crudo) as EventoWompi; } catch { return new Response("bad request", { status: 400 }); }

  const admin = createAdminClient() as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } }; rpc: (n: string, a: object) => Promise<unknown> };
  const { data: neg } = await admin.from("negocio").select("id").eq("slug", slug).maybeSingle();
  const negocioId = (neg as { id: string } | null)?.id;
  const cred = negocioId ? await leerCredenciales(negocioId).catch(() => null) : null;
  if (!negocioId || !cred) return new Response("not found", { status: 404 });

  if (!verificarEvento(evento, request.headers.get("x-event-checksum"), cred.secretoEventos)) return new Response("invalid signature", { status: 401 });
  // El primer evento con firma válida demuestra que el secreto de eventos y la URL quedaron bien configurados.
  await admin.rpc("wompi_marcar_eventos_verificados", { p_negocio_id: negocioId });

  if (evento.event !== "transaction.updated") return Response.json({ ok: true, ignorado: evento.event ?? null });
  const tx = evento.data?.transaction;
  if (!tx?.id || !tx.reference) return Response.json({ ok: true, ignorado: "SIN_TRANSACCION" });

  // La referencia identifica el pago: solo se acepta si pertenece a un intento de ESTA barbería.
  const { data: intento } = await (createAdminClient() as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } } } })
    .from("wompi_intento").select("pago_id").eq("referencia", tx.reference).eq("negocio_id", negocioId).maybeSingle();
  const pagoId = (intento as { pago_id: string } | null)?.pago_id;
  if (!pagoId) return Response.json({ ok: true, ignorado: "REFERENCIA_DESCONOCIDA" });

  try {
    const r = await sincronizarWompi(pagoId, tx.id);
    return Response.json({ ok: true, estado: r.estado });
  } catch (e) {
    console.error("[wompi] webhook", slug, e instanceof Error ? e.message : "error");
    return new Response("error", { status: 500 });
  }
}
