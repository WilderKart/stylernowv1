import { procesarFacturas } from "@/lib/fe/procesador";
import { portadorCoincide } from "@/lib/seguridad/secreto-portador";
import type { NextRequest } from "next/server";

/**
 * POST /api/fe/procesar — despierta el worker de facturas electrónicas por barbería (KIAI). Solo con `Authorization: Bearer $CRON_SECRET`.
 * Sin variables KIAI_* no llama a nadie. No está programada en vercel.json a propósito: se activa al desplegar, con autorización.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!portadorCoincide(request.headers.get("authorization"), process.env.CRON_SECRET)) return new Response("no autorizado", { status: 401 });
  const resumen = await procesarFacturas();
  return Response.json(resumen, { headers: { "Cache-Control": "no-store" } });
}
