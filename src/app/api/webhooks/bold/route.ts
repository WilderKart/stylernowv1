import { after } from "next/server";
import { procesarWebhookBold } from "@/lib/pagos/bold/webhook";

/**
 * POST /api/webhooks/bold — URL de notificaciones configurada en Bold (Integraciones → Webhooks).
 * El proxy deja pasar `/api/webhooks/*` sin sesión: la autenticidad la decide la firma `x-bold-signature`.
 */

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return procesarWebhookBold(request, { despues: (tarea) => after(tarea) });
}

/** Comprobación de que la URL existe (no revela nada). */
export function GET() {
  return Response.json({ ok: true });
}
