import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { LEYENDA_COMPROBANTE_INTERNO, nombreMedio, type DatosComprobante } from "./interno";

const cop = (v: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(v);

/** PDF del comprobante interno. La leyenda va siempre, en el encabezado y en el pie. */
export async function generarPdfComprobanteInterno(d: DatosComprobante): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([420, 595]);
  const fuente = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 560;
  const linea = (t: string, o: { b?: boolean; s?: number; x?: number } = {}) => { pagina.drawText(t, { x: o.x ?? 30, y, size: o.s ?? 10, font: o.b ? negrita : fuente, color: rgb(0.1, 0.1, 0.1) }); y -= (o.s ?? 10) + 6; };
  const leyenda = () => {
    // Se parte en renglones de ancho fijo para que nunca se corte la leyenda.
    const palabras = LEYENDA_COMPROBANTE_INTERNO.split(" "); let actual = "";
    for (const p of palabras) { if ((actual + " " + p).length > 62) { linea(actual.trim(), { b: true, s: 8.5 }); actual = p; } else actual += " " + p; }
    if (actual) linea(actual.trim(), { b: true, s: 8.5 });
  };
  leyenda(); y -= 6;
  linea(d.negocio, { b: true, s: 14 });
  if (d.nit) linea(`NIT ${d.nit}`);
  linea(`Comprobante interno N.º ${d.numero}`, { b: true, s: 12 });
  linea(`Fecha: ${new Date(d.fecha).toLocaleString("es-CO", { timeZone: "America/Bogota" })}`); y -= 8;
  for (const l of d.lineas) linea(`${l.cantidad} x ${l.descripcion.slice(0, 40)}   ${cop(l.precio * l.cantidad)}`);
  y -= 6; linea(`Total: ${cop(d.total)}`, { b: true, s: 12 });
  for (const m of d.medios) linea(`Pagado con ${nombreMedio(m.medio)}: ${cop(m.monto)}`);
  if (d.propina > 0) linea(`Propina voluntaria (no incluida en el total): ${cop(d.propina)}`);
  y = 90; leyenda();
  return pdf.save();
}
