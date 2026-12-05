import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_FISCAL } from "./archivos";
import type { DocumentoTomado, Repositorio } from "./servicio";
import type { Emision, EntornoFiscal } from "./tipos";

type Respuesta = { data: unknown; error: { message: string; code?: string } | null };
type Rpc = { rpc: (n: string, a?: object) => Promise<Respuesta> };

/** Cliente de sistema (service_role). Las funciones y tablas de las migraciones 220-221 aún no están en los tipos generados. */
export function adminFiscal() {
  return createAdminClient();
}

export async function rpcFiscal<T = unknown>(nombre: string, args?: object): Promise<T> {
  const { data, error } = await (adminFiscal() as unknown as Rpc).rpc(nombre, args);
  if (error) throw new Error(`${nombre}: ${error.message}`);
  return data as T;
}

export const repositorioFiscal: Repositorio = {
  tomar: (proveedor, entorno, limite) => rpcFiscal<DocumentoTomado[]>("fiscal_tomar", { p_proveedor: proveedor, p_entorno: entorno, p_limite: limite }),
  preparar: async (id, lease, proveedor, reservar) => {
    const r = await rpcFiscal<{ ok: boolean; motivo?: string; emision?: Emision }>("fiscal_preparar", { p_id: id, p_lease: lease, p_proveedor: proveedor, p_reservar: reservar });
    return r.ok && r.emision ? { ok: true, emision: r.emision } : { ok: false, motivo: r.motivo ?? "DETENIDO" };
  },
  marcarTransmision: async (id, lease, payload) => {
    await rpcFiscal("fiscal_marcar_transmision", { p_id: id, p_lease: lease, p_payload: payload });
  },
  resultado: (id, lease, r) => rpcFiscal<string>("fiscal_resultado", { p_id: id, p_lease: lease, p: r }),
  pausar: async (motivo) => {
    await rpcFiscal("fiscal_pausar", { p_motivo: motivo });
  },
  pendientesArchivos: (proveedor, entorno: EntornoFiscal, limite) =>
    rpcFiscal<DocumentoTomado[]>("fiscal_pendientes_archivos", { p_proveedor: proveedor, p_entorno: entorno, p_limite: limite }),
  guardarArchivo: async (id, clase, ruta, contenido, tipo, hash) => {
    // XML y AttachedDocument no se sobrescriben; el PDF sí puede regenerarse.
    const { error } = await adminFiscal().storage.from(BUCKET_FISCAL).upload(ruta, contenido, { contentType: tipo, upsert: clase === "pdf" });
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`storage: ${error.message}`);
    // Si ya había un objeto, manda lo almacenado: el hash registrado siempre es el de los bytes que se van a entregar.
    const real = error ? (await import("./archivos")).sha256(await descargarArchivoFiscal(ruta, null)) : hash;
    await rpcFiscal("fiscal_registrar_archivo", { p_id: id, p_clase: clase, p_ruta: ruta, p_sha256: real });
  },
};

export async function descargarArchivoFiscal(ruta: string, hashEsperado: string | null): Promise<Buffer> {
  const { data, error } = await adminFiscal().storage.from(BUCKET_FISCAL).download(ruta);
  if (error || !data) throw new Error(`storage: ${error?.message ?? "sin contenido"}`);
  const contenido = Buffer.from(await data.arrayBuffer());
  if (hashEsperado) {
    const { sha256 } = await import("./archivos");
    if (sha256(contenido) !== hashEsperado) throw new Error("INTEGRIDAD_DE_ARCHIVO_NO_COINCIDE");
  }
  return contenido;
}
