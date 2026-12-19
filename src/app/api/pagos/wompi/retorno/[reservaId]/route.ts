import { verificarRetornoWompi } from "@/lib/pagos/wompi/retorno";

/**
 * `redirect-url` del checkout de Wompi: vuelve aquí con `?id=<transacción>`. Se confirma contra Wompi y se redirige a la reserva;
 * la pantalla sigue consultando el estado real, así que un fallo aquí nunca confirma ni rechaza nada por sí mismo.
 */
export async function GET(request: Request, ctx: { params: Promise<{ reservaId: string }> }) {
  const { reservaId } = await ctx.params;
  const u = new URL(request.url);
  const destino = new URL(`/reserva/${/^[0-9a-f-]{36}$/i.test(reservaId) ? reservaId : ""}`, u.origin);
  destino.searchParams.set("desde", "pago");
  if (/^[0-9a-f-]{36}$/i.test(reservaId)) await verificarRetornoWompi(reservaId, u.searchParams.get("id")).catch(() => null);
  return Response.redirect(destino, 303);
}
