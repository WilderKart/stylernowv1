import { ejecutarCicloFE } from "@/lib/fe/ciclo";
import { portadorCoincide } from "@/lib/seguridad/secreto-portador";
import type { NextRequest } from "next/server";

/**
 * /api/fe/procesar — ciclo del módulo de facturas electrónicas por barbería (preparación automática, KIAI, correos y alertas).
 * Solo con `Authorization: Bearer $CRON_SECRET`. GET para el cron de Vercel; POST para un disparador externo más frecuente.
 * Sin variables KIAI_* no llama a KIAI: los documentos quedan en cola. El ciclo es idempotente y tolera ejecuciones simultáneas.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function manejar(request: NextRequest) {
  if (!portadorCoincide(request.headers.get("authorization"), process.env.CRON_SECRET)) return new Response("no autorizado", { status: 401 });
  const resumen = await ejecutarCicloFE();
  return Response.json(resumen, { headers: { "Cache-Control": "no-store" } });
}

export const GET = manejar;
export const POST = manejar;
