import { verificarRetornoCompraWompi } from "@/lib/pagos/wompi/retorno";

/**
 * `redirect-url` del checkout de Wompi para gift cards y membresías: vuelve con `?id=<transacción>`. Se confirma contra Wompi (con la llave de la
 * barbería) y se redirige a la pantalla de la compra; esa pantalla vuelve a consultar el estado real, así que este paso nunca decide nada por sí mismo.
 */
export async function GET(request: Request, ctx: { params: Promise<{ pagoId: string }> }) {
  const { pagoId } = await ctx.params;
  const u = new URL(request.url);
  const r = /^[0-9a-f-]{36}$/i.test(pagoId) ? await verificarRetornoCompraWompi(pagoId, u.searchParams.get("id")).catch(() => null) : null;
  return Response.redirect(new URL(r?.destino ?? "/", u.origin), 303);
}
