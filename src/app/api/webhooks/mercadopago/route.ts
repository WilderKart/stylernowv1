/**
 * Mercado Pago está retirado de StylerNow (migración 229). Esta ruta solo existe para que una notificación tardía reciba 410 en lugar
 * de un 404 ambiguo; no procesa, firma ni guarda nada. Antes de retirarla se verificó que no había notificaciones ni cobros pendientes.
 */
export function POST() {
  return new Response(null, { status: 410 });
}

export function GET() {
  return new Response(null, { status: 410 });
}
