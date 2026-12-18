import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { notificarAlertas, procesarCorreosFactura, type ResumenCorreos } from "./correos";
import { procesarFacturas, type ResumenProceso } from "./procesador";

export interface ResumenCiclo { preparados: number; facturas: ResumenProceso; correos: ResumenCorreos; alertas: number; avisadas: number; errores: string[] }

/** Evita dos ciclos simultáneos en la misma instancia; entre instancias la seguridad la dan los bloqueos SKIP LOCKED de la base. */
let enCurso: Promise<ResumenCiclo> | null = null;

/**
 * Un ciclo completo del módulo (se llama desde el cron, desde la ruta del worker y justo después de confirmar una emisión):
 *  1. prepara borradores automáticos de ventas completadas (nunca emite);
 *  2. envía a KIAI lo confirmado y consulta lo pendiente (no hace nada sin KIAI_FE_ENABLED);
 *  3. envía los correos de facturas aceptadas;
 *  4. evalúa alertas y avisa por correo al SuperAdmin.
 * Cada paso falla de forma aislada: un error no impide los demás y queda registrado como alerta.
 */
export function ejecutarCicloFE(): Promise<ResumenCiclo> {
  if (!enCurso) enCurso = ciclo().finally(() => { enCurso = null; });
  return enCurso;
}

async function ciclo(): Promise<ResumenCiclo> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createAdminClient() as any;
  const r: ResumenCiclo = {
    preparados: 0,
    facturas: { habilitado: false, tomados: 0, enviados: 0, consultados: 0, aceptados: 0, rechazados: 0, errores: 0, inciertos: 0 },
    correos: { encolados: 0, enviados: 0, fallidos: 0 },
    alertas: 0, avisadas: 0, errores: [],
  };
  const paso = async (nombre: string, f: () => Promise<void>) => {
    try { await f(); } catch (e) {
      r.errores.push(nombre);
      console.error(`[fe] falló el paso ${nombre}`, e instanceof Error ? e.message.slice(0, 120) : "ERROR");
      try { await db.rpc("fe_alerta_emitir", { p_tipo: "ERROR_PROCESAMIENTO", p_severidad: "CRITICA", p_titulo: `Falló el paso «${nombre}» del procesamiento`, p_detalle: {}, p_clave: `PASO:${nombre}` }); } catch { /* sin base no hay dónde registrar */ }
    }
  };
  await paso("preparacion", async () => { const { data } = await db.rpc("fe_preparar_automaticas", { p_limite: 20 }); r.preparados = typeof data === "number" ? data : 0; });
  await paso("facturas", async () => { r.facturas = await procesarFacturas(); });
  await paso("correos", async () => { r.correos = await procesarCorreosFactura(); });
  await paso("alertas", async () => {
    const { data } = await db.rpc("fe_alertas_evaluar");
    r.alertas = typeof data === "number" ? data : 0;
    r.avisadas = (await notificarAlertas()).enviadas;
  });
  return r;
}
