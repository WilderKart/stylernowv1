import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { cifrar, descifrar } from "../cifrado";
import type { EntornoWompi } from "./cliente";

/** Credenciales descifradas de UNA barbería. Solo viven en memoria durante la petición; nunca se devuelven al navegador ni se registran. */
export interface CredencialesWompi {
  negocioId: string;
  llavePublica: string;
  llavePrivada: string;
  secretoIntegridad: string;
  secretoEventos: string;
  entorno: EntornoWompi;
  activa: boolean;
}

// El cliente admin no conoce estas tablas en los tipos generados.
type Admin = { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown }> } } } };

export async function leerCredenciales(negocioId: string, opciones: { soloActivas?: boolean } = {}): Promise<CredencialesWompi | null> {
  const { data } = await (createAdminClient() as unknown as Admin)
    .from("wompi_credencial")
    .select("negocio_id, public_key, private_key_enc, integrity_secret_enc, events_secret_enc, entorno, activa")
    .eq("negocio_id", negocioId)
    .maybeSingle();
  const f = data as { negocio_id: string; public_key: string; private_key_enc: string; integrity_secret_enc: string; events_secret_enc: string; entorno: EntornoWompi; activa: boolean } | null;
  if (!f || (opciones.soloActivas && !f.activa)) return null;
  return {
    negocioId: f.negocio_id, llavePublica: f.public_key, entorno: f.entorno, activa: f.activa,
    llavePrivada: descifrar(f.private_key_enc), secretoIntegridad: descifrar(f.integrity_secret_enc), secretoEventos: descifrar(f.events_secret_enc),
  };
}

export const cifrarSecretos = (s: { llavePrivada: string; secretoIntegridad: string; secretoEventos: string }) => ({
  privada: cifrar(s.llavePrivada.trim()), integridad: cifrar(s.secretoIntegridad.trim()), eventos: cifrar(s.secretoEventos.trim()),
});
