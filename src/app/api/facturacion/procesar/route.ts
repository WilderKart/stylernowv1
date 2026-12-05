import { ejecutarFacturacion } from "@/lib/facturacion/ejecutar";
import { rpcFiscal } from "@/lib/facturacion/repositorio";
import { portadorCoincide } from "@/lib/seguridad/secreto-portador";
import type { NextRequest } from "next/server";

/**
 * POST /api/facturacion/procesar — despierta el worker fiscal. La llama la base cada 5 minutos (migración 221) con un secreto que
 * solo existe en Vault, o un operador con CRON_SECRET. No lee el cuerpo y solo devuelve conteos.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** El secreto se lee de la base como mucho una vez por minuto: las peticiones sin autorización no generan carga. */
let cache: { valor: string | null; hasta: number } | null = null;
async function secretoDespacho() {
  if (!cache || Date.now() >= cache.hasta) {
    const valor = await rpcFiscal<string>("fiscal_despacho_secreto").catch(() => null);
    cache = { valor, hasta: Date.now() + (valor ? 60_000 : 5_000) };
  }
  return cache.valor;
}

export async function POST(request: NextRequest) {
  const autorizacion = request.headers.get("authorization");
  let autorizado = portadorCoincide(autorizacion, process.env.CRON_SECRET);
  if (!autorizado && autorizacion && autorizacion.length < 220) {
    const secreto = await secretoDespacho();
    autorizado = !!secreto && secreto.length >= 16 && portadorCoincide(autorizacion, secreto);
  }
  if (!autorizado) return new Response("no autorizado", { status: 401 });

  try {
    return Response.json(await ejecutarFacturacion(10));
  } catch (e) {
    console.error("[facturacion] el worker falló", e instanceof Error ? e.message : e);
    return new Response("error procesando", { status: 500 });
  }
}
