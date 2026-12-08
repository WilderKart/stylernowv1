/**
 * Retención de comprobantes de pago directo (migración 226): el archivo se borra a los 18 meses de la cita; el registro del pago
 * y la huella del archivo se conservan. Lo ejecuta el cron diario con el cliente de servicio.
 */

export const BUCKET_COMPROBANTES = "pagos-directos";

interface ClienteRetencion {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from: (bucket: string) => {
      remove: (rutas: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
    };
  };
}

export interface ResultadoRetencion {
  revisados: number;
  eliminados: number;
  fallidos: number;
}

export async function purgarComprobantesVencidos(admin: ClienteRetencion, limite = 100): Promise<ResultadoRetencion> {
  const { data, error } = await admin.rpc("pago_directo_comprobantes_a_purgar_srv", { p_limite: limite });
  if (error) throw new Error(error.message);
  const filas = ((data ?? []) as { pago_id: string; ruta: string | null }[]).filter((f) => f.ruta);
  let eliminados = 0;
  let fallidos = 0;
  for (const f of filas) {
    // Primero el archivo; solo si Storage lo confirma se marca el pago (si falla, se reintenta mañana).
    const { error: eArchivo } = await admin.storage.from(BUCKET_COMPROBANTES).remove([f.ruta as string]);
    if (eArchivo) {
      fallidos += 1;
      continue;
    }
    const { error: eMarca } = await admin.rpc("pago_directo_marcar_comprobante_eliminado_srv", { p_pago_id: f.pago_id });
    if (eMarca) fallidos += 1;
    else eliminados += 1;
  }
  return { revisados: filas.length, eliminados, fallidos };
}
