/** Leyenda OBLIGATORIA del comprobante interno (no es factura electrónica ni documento equivalente). No editable por el negocio. */
export const LEYENDA_COMPROBANTE_INTERNO =
  "COMPROBANTE INTERNO DE VENTA — NO ES FACTURA ELECTRÓNICA NI DOCUMENTO EQUIVALENTE ELECTRÓNICO. No ha sido transmitido ni validado por la DIAN.";

export interface DatosComprobante {
  numero: number;
  fecha: string;
  negocio: string;
  nit: string | null;
  lineas: Array<{ descripcion: string; cantidad: number; precio: number }>;
  total: number;
  propina: number;
  medios: Array<{ medio: string; monto: number }>;
}

const MEDIOS: Record<string, string> = { EFECTIVO: "Efectivo", DATAFONO_PROPIO: "Datáfono", ANTICIPO_PAGO_DIRECTO: "Anticipo" };
export const nombreMedio = (m: string) => MEDIOS[m] ?? m;

/** Arma los datos a partir de la fila de fe_documento y el perfil. Sin CUFE, sin QR y sin numeración fiscal: por diseño. */
export function datosDesdeDocumento(d: { numero_interno: number | null; created_at: string; lineas: unknown; totales: unknown; propina: number | string; medios_pago: unknown },
  negocio: string, nit: string | null): DatosComprobante {
  const lineas = (Array.isArray(d.lineas) ? d.lineas : []) as Array<Record<string, unknown>>;
  const totales = (d.totales ?? {}) as Record<string, unknown>;
  return {
    numero: Number(d.numero_interno ?? 0), fecha: d.created_at, negocio, nit,
    lineas: lineas.map((l) => ({ descripcion: String(l.descripcion ?? ""), cantidad: Number(l.cantidad ?? 1), precio: Number(l.precio ?? 0) })),
    total: Number(totales.total ?? 0), propina: Number(d.propina ?? 0),
    medios: ((Array.isArray(d.medios_pago) ? d.medios_pago : []) as Array<Record<string, unknown>>).map((m) => ({ medio: String(m.medio ?? ""), monto: Number(m.monto ?? 0) })),
  };
}
