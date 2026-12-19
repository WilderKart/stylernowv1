import { verificarRetornoWompi } from "@/lib/pagos/wompi/retorno";

/** GET /api/pagos/wompi/verificar?transaction_id=…&reserva_id=… — confirma contra Wompi (con la llave de la barbería) si el webhook no llegó. */
export async function GET(request: Request) {
  const u = new URL(request.url);
  const reservaId = u.searchParams.get("reserva_id") ?? "";
  const tx = u.searchParams.get("transaction_id");
  if (!/^[0-9a-f-]{36}$/i.test(reservaId)) return Response.json({ ok: false, codigo: "RESERVA_INVALIDA" }, { status: 400 });
  const r = await verificarRetornoWompi(reservaId, tx);
  if (!r.ok) return Response.json(r, { status: r.codigo === "NO_AUTENTICADO" ? 401 : 404 });
  return Response.json({ ok: true, estado: r.resultado.estado });
}
