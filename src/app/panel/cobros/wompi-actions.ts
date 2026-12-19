"use server";

import { resolverContexto } from "@/lib/auth/resolver-contexto";
import { cifrarSecretos, leerCredenciales } from "@/lib/pagos/wompi/credenciales";
import { entornoDeLlavePublica, entornoPermitido, probarCredenciales } from "@/lib/pagos/wompi/cliente";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export interface EstadoWompi {
  estado: "NO_CONFIGURADO" | "GUARDADA" | "VERIFICADA" | "ACTIVA";
  entorno: "SANDBOX" | "PRODUCCION" | null;
  llavePublica: string | null;
  verificadaAt: string | null;
  eventosVerificadosAt: string | null;
  ultimoError: string | null;
  /** URL que la barbería pega en su panel de Wompi (identifica a la barbería por la ruta). */
  webhookUrl: string;
}
type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Rpc = { rpc: (n: string, a?: object) => Promise<{ data: unknown; error: { message: string } | null }>; from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } } };

async function sesionDueno() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("NO_AUTENTICADO");
  const c = await resolverContexto();
  if (c.rol !== "BARBERIA" || !c.negocioId || c.userId !== user.id) throw new Error("NO_AUTORIZADO");
  return { db: supabase as unknown as Rpc, negocioId: c.negocioId };
}

const sitio = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const msg = (e: unknown) => (e instanceof Error && ["NO_AUTENTICADO", "NO_AUTORIZADO"].includes(e.message) ? "Solo el dueño del negocio puede configurar Wompi." : "No pudimos completar la acción. Intenta de nuevo.");

export async function obtenerEstadoWompi(): Promise<Resultado<{ data: EstadoWompi }>> {
  try {
    const { db, negocioId } = await sesionDueno();
    const { data: neg } = await db.from("negocio").select("slug").eq("id", negocioId).maybeSingle();
    const slug = (neg as { slug: string } | null)?.slug ?? "";
    const { data, error } = await db.rpc("wompi_credenciales_estado", { p_negocio_id: negocioId });
    if (error) return { ok: false, error: "No pudimos leer el estado de Wompi." };
    const d = (data ?? {}) as Record<string, string | null>;
    return { ok: true, data: {
      estado: (d.estado as EstadoWompi["estado"]) ?? "NO_CONFIGURADO", entorno: (d.entorno as EstadoWompi["entorno"]) ?? null, llavePublica: d.llave_publica ?? null,
      verificadaAt: d.verificada_at ?? null, eventosVerificadosAt: d.eventos_verificados_at ?? null, ultimoError: d.ultimo_error ?? null,
      webhookUrl: `${sitio()}/api/webhooks/wompi/${slug}`,
    } };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

/** Guarda las 4 llaves. Los secretos se cifran aquí (AES-256-GCM) y NUNCA vuelven al navegador. Cambiar cualquier dato desactiva el cobro hasta probar la conexión. */
export async function guardarCredencialesWompi(f: { llavePublica: string; llavePrivada: string; secretoIntegridad: string; secretoEventos: string }): Promise<Resultado> {
  try {
    const { db, negocioId } = await sesionDueno();
    const pub = f.llavePublica.trim(), prv = f.llavePrivada.trim(), integ = f.secretoIntegridad.trim(), ev = f.secretoEventos.trim();
    const entorno = entornoDeLlavePublica(pub);
    if (!entorno) return { ok: false, error: "La llave pública debe empezar por pub_test_ o pub_prod_." };
    if (!entornoPermitido(entorno, negocioId)) return { ok: false, error: "Aquí solo se aceptan llaves de producción (pub_prod_…)." };
    const t = entorno === "SANDBOX" ? "test" : "prod";
    if (!prv.startsWith(`prv_${t}_`)) return { ok: false, error: `La llave privada debe empezar por prv_${t}_ (mismo ambiente que la pública).` };
    if (!integ.startsWith(`${t}_integrity_`)) return { ok: false, error: `El secreto de integridad debe empezar por ${t}_integrity_.` };
    if (!ev.startsWith(`${t}_events_`)) return { ok: false, error: `El secreto de eventos debe empezar por ${t}_events_.` };
    const c = cifrarSecretos({ llavePrivada: prv, secretoIntegridad: integ, secretoEventos: ev });
    const { error } = await db.rpc("wompi_credenciales_guardar", { p_negocio_id: negocioId, p_public_key: pub, p_private_enc: c.privada, p_integrity_enc: c.integridad, p_events_enc: c.eventos });
    if (error) return { ok: false, error: error.message.includes("NO_AUTORIZADO") ? "Solo el dueño puede configurar Wompi." : "No pudimos guardar las llaves." };
    revalidatePath("/panel/cobros");
    return { ok: true };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

/** «Probar conexión»: valida contra Wompi la llave pública y la privada guardadas; si pasan, la conexión queda verificada y ya puede activarse. */
export async function probarConexionWompi(): Promise<Resultado<{ mensaje: string }>> {
  try {
    const { negocioId } = await sesionDueno();
    const cred = await leerCredenciales(negocioId);
    if (!cred) return { ok: false, error: "Primero guarda tus llaves de Wompi." };
    const r = await probarCredenciales(cred.llavePublica, cred.llavePrivada, negocioId);
    await (createAdminClient() as unknown as Rpc).rpc("wompi_marcar_verificada", { p_negocio_id: negocioId, p_ok: r.ok, p_error: r.ok ? null : r.mensaje });
    revalidatePath("/panel/cobros");
    return r.ok ? { ok: true, mensaje: r.mensaje } : { ok: false, error: r.mensaje };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

export async function activarWompi(activa: boolean): Promise<Resultado> {
  try {
    const { db, negocioId } = await sesionDueno();
    const { error } = await db.rpc("wompi_credenciales_activar", { p_negocio_id: negocioId, p_activa: activa });
    if (error) return { ok: false, error: error.message.includes("CONEXION_NO_VERIFICADA") ? "Prueba la conexión antes de activar los pagos en línea." : "No pudimos cambiar el estado." };
    revalidatePath("/panel/cobros");
    return { ok: true };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

export async function eliminarWompi(): Promise<Resultado> {
  try {
    const { db, negocioId } = await sesionDueno();
    const { error } = await db.rpc("wompi_credenciales_borrar", { p_negocio_id: negocioId });
    if (error) return { ok: false, error: "No pudimos eliminar las llaves." };
    revalidatePath("/panel/cobros");
    return { ok: true };
  } catch (e) { return { ok: false, error: msg(e) }; }
}
