import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { leerConfigKiai, type ConfigKiai } from "./kiai/config";
import { consultarValidacion, emitirDocumento, obtenerRepresentacion, type Transporte } from "./kiai/cliente";
import { construirDocumento, interpretarRespuesta } from "./kiai/mapeo";

/**
 * Worker de facturas electrónicas. Pasos (todos idempotentes; ver migración 243):
 *  1. Marca como inciertos los envíos sin respuesta (NO los reenvía solos: primero se consulta).
 *  2. Toma documentos EN_COLA (fe_tomar_envios usa SKIP LOCKED: dos workers nunca toman el mismo).
 *  3. Envía a KIAI con la clave de idempotencia del documento y registra el resultado.
 *  4. Consulta los EN_VALIDACION con DoceId: la aceptación de la DIAN llega por consulta (no hay webhooks documentados, Q6).
 * Sin KIAI_FE_ENABLED + URL + clave, NO se llama a nadie y los documentos quedan en cola.
 */
export interface ResumenProceso { habilitado: boolean; tomados: number; enviados: number; consultados: number; aceptados: number; rechazados: number; errores: number; inciertos: number }

export async function procesarFacturas(opciones: { cfg?: ConfigKiai; transporte?: Transporte; limite?: number } = {}): Promise<ResumenProceso> {
  const cfg = opciones.cfg ?? leerConfigKiai();
  const r: ResumenProceso = { habilitado: cfg.habilitado, tomados: 0, enviados: 0, consultados: 0, aceptados: 0, rechazados: 0, errores: 0, inciertos: 0 };
  if (!cfg.habilitado) return r;
  // Las tablas fe_* aún no están en types/database.ts (se regeneran al aplicar la migración): cliente sin tipos estrictos.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createAdminClient() as any;
  const t = opciones.transporte ?? fetch;

  const { data: inc } = await db.rpc("fe_marcar_inciertos", { p_minutos: 10 });
  r.inciertos = typeof inc === "number" ? inc : 0;

  const { data: tomados } = await db.rpc("fe_tomar_envios", { p_limite: opciones.limite ?? 10 });
  for (const { documento_id: id } of (tomados ?? []) as Array<{ documento_id: string }>) {
    r.tomados++;
    const { data: doc } = await db.from("fe_documento").select("*").eq("id", id).single();
    const { data: perfil } = doc ? await db.from("fe_perfil_tributario").select("*").eq("negocio_id", doc.negocio_id).single() : { data: null };
    if (!doc || !perfil) { await db.rpc("fe_registrar_resultado", { p_documento_id: id, p_estado: "ERROR_TECNICO", p_motivo: "PERFIL_O_DOCUMENTO_NO_ENCONTRADO" }); r.errores++; continue; }
    // Nunca se envía a un ambiente distinto del autorizado por el perfil (producción exige autorización verificada en la base).
    let cuerpo;
    try { cuerpo = construirDocumento(doc as never, perfil as never); }
    catch (e) { await db.rpc("fe_registrar_resultado", { p_documento_id: id, p_estado: "ERROR_TECNICO", p_motivo: (e as Error).message }); r.errores++; continue; }

    const res = await emitirDocumento(cfg, cuerpo, t);
    if (!res.ok) {
      // Credenciales rechazadas o falla de comunicación: se avisa al SuperAdmin (alerta deduplicada y persistente).
      if (res.tipo === "HTTP_4XX" && (res.estado === 401 || res.estado === 403)) {
        await db.rpc("fe_alerta_emitir", { p_tipo: "KIAI_CREDENCIALES", p_severidad: "CRITICA", p_titulo: "KIAI rechazó las credenciales (401/403)", p_detalle: { estado: res.estado }, p_clave: "KIAI_CREDENCIALES" });
      } else if (res.tipo === "TIMEOUT" || res.tipo === "RED" || res.tipo === "HTTP_5XX") {
        await db.rpc("fe_alerta_emitir", { p_tipo: "KIAI_COMUNICACION", p_severidad: "AVISO", p_titulo: "Falla de comunicación con KIAI", p_detalle: { tipo: res.tipo, estado: res.estado ?? null }, p_clave: "KIAI_COMUNICACION" });
      }
      // Timeout/red/5xx: el envío PUDO salir. Se deja ENVIANDO; fe_marcar_inciertos lo pasa a consulta, no a reenvío ciego.
      if (res.tipo === "HTTP_4XX" || res.tipo === "RESPUESTA_INVALIDA") {
        await db.rpc("fe_registrar_resultado", { p_documento_id: id, p_estado: "ERROR_TECNICO", p_motivo: `KIAI_${res.tipo}_${res.estado ?? ""}: ${res.detalle ?? ""}`.slice(0, 400) });
        r.errores++;
      }
      continue;
    }
    r.enviados++;
    const i = interpretarRespuesta(res.datos, cfg);
    await db.rpc("fe_registrar_resultado", { p_documento_id: id, p_estado: i.estado, p_doce_id: i.doceId, p_cufe: i.cufe, p_motivo: i.motivo, p_peticion: cuerpo, p_respuesta: res.datos as never, p_evento_externo: `emision-${id}` });
    if (i.estado === "ACEPTADA") r.aceptados++; else if (i.estado === "RECHAZADA") r.rechazados++;
  }

  const { data: pend } = await db.from("fe_documento").select("id, kiai_doce_id").eq("tipo", "FACTURA").eq("estado", "EN_VALIDACION").not("kiai_doce_id", "is", null).order("updated_at").limit(20);
  for (const d of pend ?? []) {
    const c = await consultarValidacion(cfg, d.kiai_doce_id as string, t);
    if (!c.ok) continue;
    r.consultados++;
    const i = interpretarRespuesta(c.datos, cfg);
    if (i.estado === "EN_VALIDACION") continue;
    let b64: string | null = null;
    if (i.estado === "ACEPTADA") { const rep = await obtenerRepresentacion(cfg, d.kiai_doce_id as string, t); if (rep.ok) b64 = rep.datos.B64 ?? null; }
    await db.rpc("fe_registrar_resultado", { p_documento_id: d.id, p_estado: i.estado, p_doce_id: i.doceId, p_cufe: i.cufe, p_motivo: i.motivo, p_respuesta: c.datos as never, p_evento_externo: `consulta-${d.id}-${i.estado}`, p_representacion_b64: b64 });
    if (i.estado === "ACEPTADA") r.aceptados++; else if (i.estado === "RECHAZADA") r.rechazados++;
  }
  return r;
}
