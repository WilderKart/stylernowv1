/**
 * Adaptador de MATIAS API (documentación v3.10.0 y catálogos públicos del sandbox, verificados el 2026-12-03).
 * Los ids de catálogo de MATIAS viven SOLO aquí. Pendiente de validar contra una cuenta sandbox real: ver docs/facturacion/.
 */
import {
  EmisionNoTraducible,
  type Archivos,
  type ClaseArchivo,
  type ConsumoProveedor,
  type Emision,
  type ProveedorFacturacion,
  type ResultadoProveedor,
} from "../tipos";
import { base64ABuffer, dinero, obj, pedir, resumirRespuesta, texto, type Obj, type RespuestaHttp, type Transporte } from "./http";

const TIPO_DOCUMENTO = { FACTURA: 7, NOTA_CREDITO: 5 } as const; // catálogo /document-type: 7 = factura (código DIAN 01), 5 = nota crédito
const OPERACION = { FACTURA: 1, NOTA_CREDITO: 12 } as const; // 12 = nota crédito que referencia factura
const CONCEPTO_NOTA = { ANULACION: "2", DEVOLUCION_PARCIAL: "1" } as const; // catálogo /correction-notes
const IDENTIDAD = { CC: "1", CE: "2", NIT: "3", PASAPORTE: "9", PPT: "13" } as const;
const RESPONSABILIDAD: Record<string, number> = { "O-13": 1, "O-15": 2, "O-23": 3, "O-47": 4, "R-99-PN": 5 };
const UNIDAD: Record<string, string> = { "94": "70", ZZ: "1093" };

export function construirPayloadMatias(e: Emision, opciones: { enviarCorreoProveedor: boolean }): Record<string, unknown> {
  const medio = Number(e.medio_pago_dian === "ZZZ" ? 75 : e.medio_pago_dian);
  if (![10, 42, 47, 48, 49, 75].includes(medio)) throw new EmisionNoTraducible("MEDIO_DE_PAGO_SIN_EQUIVALENCIA_EN_MATIAS");
  const conImpuesto = e.lineas.some((l) => l.tratamiento_iva !== "EXCLUIDO");
  const impuestos = (l: Emision["lineas"][number]) =>
    l.tratamiento_iva === "EXCLUIDO" ? undefined : [{ tax_id: "1", tax_amount: l.impuesto, taxable_amount: l.base, percent: l.tarifa_iva }];

  const lineas = e.lineas.map((l) => {
    const unidad = UNIDAD[l.unidad];
    if (!unidad) throw new EmisionNoTraducible("UNIDAD_SIN_EQUIVALENCIA_EN_MATIAS");
    return {
      invoiced_quantity: String(l.cantidad),
      base_quantity: String(l.cantidad),
      quantity_units_id: unidad,
      line_extension_amount: dinero(l.base),
      price_amount: dinero(l.precio_unitario),
      free_of_charge_indicator: false,
      description: l.descripcion,
      code: l.codigo,
      type_item_identifications_id: "4",
      reference_price_id: "1",
      ...(impuestos(l) ? { tax_totals: impuestos(l) } : {}),
    };
  });
  const a = e.adquirente;
  const baseGravable = e.lineas.filter((l) => l.tratamiento_iva !== "EXCLUIDO").reduce((s, l) => s + l.base, 0);
  const cabecera: Obj = {
    uuid: e.uuid,
    resolution_number: e.resolucion,
    ...(e.prefijo ? { prefix: e.prefijo } : {}),
    document_number: String(e.numero),
    date: e.fecha,
    time: e.hora,
    operation_type_id: OPERACION[e.tipo],
    type_document_id: TIPO_DOCUMENTO[e.tipo],
    graphic_representation: 1,
    send_email: opciones.enviarCorreoProveedor ? 1 : 0,
    notes: `Referencia StylerNow ${e.referencia.pago_id}`,
    payments: [{ payment_method_id: 1, means_payment_id: medio, value_paid: dinero(e.totales.total) }],
    customer: {
      company_name: a.razon_social,
      dni: a.numero,
      email: a.email,
      identity_document_id: IDENTIDAD[a.tipo_documento],
      type_organization_id: a.tipo_persona === "JURIDICA" ? 1 : 2,
      tax_regime_id: a.responsable_iva ? 1 : 2,
      tax_level_id: RESPONSABILIDAD[a.responsabilidad ?? "R-99-PN"] ?? 5,
      ...(a.direccion ? { address: a.direccion } : {}),
    },
    lines: lineas,
    legal_monetary_totals: {
      line_extension_amount: dinero(e.totales.base),
      tax_exclusive_amount: conImpuesto ? dinero(baseGravable) : "0.00",
      tax_inclusive_amount: dinero(e.totales.total),
      payable_amount: dinero(e.totales.total),
    },
    ...(conImpuesto
      ? {
          tax_totals: e.lineas
            .filter((l) => l.tratamiento_iva !== "EXCLUIDO")
            .map((l) => ({ tax_id: "1", tax_amount: l.impuesto, taxable_amount: l.base, percent: l.tarifa_iva })),
        }
      : {}),
  };
  if (e.tipo === "NOTA_CREDITO") {
    if (!e.nota) throw new EmisionNoTraducible("NOTA_SIN_FACTURA_ORIGEN");
    const referencia = `${e.nota.factura.prefijo}${e.nota.factura.numero}`;
    cabecera.billing_reference = { number: referencia, date: e.nota.factura.fecha, uuid: e.nota.factura.cufe };
    cabecera.discrepancy_response = { reference_id: referencia, response_id: CONCEPTO_NOTA[e.nota.motivo] };
  }
  return cabecera;
}

/** Traduce la respuesta de emisión: 200 + success NO basta; manda response.IsValid y StatusCode. */
export function interpretarEmisionMatias(r: RespuestaHttp): ResultadoProveedor {
  const j = obj(r.json);
  const respuesta = resumirRespuesta(j) as Obj;
  const codigo = texto(j.code);
  const mensaje = texto(j.message) ?? `HTTP ${r.status}`;
  const dian = obj(j.response);
  const avisos = Array.isArray(j.warnings) ? j.warnings.map((w) => texto(obj(w).code) ?? "") : [];

  if (r.status === 200 || r.status === 201) {
    if (avisos.includes("ALREADY_AUTHORIZED_OTHER_CONTENT")) return { estado: "REVISION", motivo: "NUMERO_AUTORIZADO_CON_OTRO_CONTENIDO", respuesta };
    if (avisos.includes("ALREADY_PROCESSED_NOT_CONFIRMED")) return { estado: "INCIERTA", motivo: "PROCESADO_SIN_CONFIRMAR", respuesta };
    const cufe = texto(j.XmlDocumentKey) ?? texto(dian.XmlDocumentKey);
    if (texto(dian.StatusCode) === "98") return { estado: "EN_VALIDACION", cufe, proveedorRef: texto(j.uuid), respuesta };
    if (String(dian.IsValid) === "true" && String(dian.StatusCode) === "00" && cufe) {
      const archivos: Archivos = {};
      const xml = base64ABuffer(j.XmlBase64Bytes);
      const adjunto = base64ABuffer(obj(j.AttachedDocument).data);
      const pdf = base64ABuffer(obj(j.pdf).data);
      if (xml) archivos.xml = xml;
      if (adjunto) archivos.adjunto = adjunto;
      if (pdf) archivos.pdf = pdf;
      return { estado: "VALIDADA", cufe, proveedorRef: texto(j.uuid), respuesta, archivos };
    }
    if (String(dian.IsValid) === "false") {
      const errores = obj(dian.ErrorMessage).string;
      return { estado: "RECHAZADA", cufe, proveedorRef: texto(j.uuid), motivo: (Array.isArray(errores) ? errores.join(" | ") : texto(dian.StatusDescription) ?? "RECHAZO_DIAN").slice(0, 300), respuesta };
    }
    // Habilitación (set de pruebas, asíncrono) o forma desconocida: nunca se da por válida.
    return { estado: texto(j.ZipKey) ? "EN_VALIDACION" : "INCIERTA", cufe, proveedorRef: texto(j.ZipKey) ?? texto(j.uuid), motivo: "RESPUESTA_SIN_VEREDICTO_DIAN", respuesta };
  }
  if (codigo === "DOCUMENT_POSSIBLY_SENT") return { estado: "INCIERTA", proveedorRef: texto(obj(j.data).uuid), motivo: codigo, respuesta };
  if (codigo === "DOCUMENT_IN_TRANSMISSION" || codigo === "DOCUMENT_IN_VALIDATION") return { estado: "EN_VALIDACION", proveedorRef: texto(obj(j.data).uuid), motivo: codigo, reintentarEnSeg: 180, respuesta };
  if (codigo === "DIAN_STATUS_UNAVAILABLE") return { estado: "INCIERTA", motivo: codigo, reintentarEnSeg: 300, respuesta };
  if (r.status === 401 || r.status === 402 || r.status === 403) return { estado: "PAUSAR", motivo: `MATIAS_${r.status}`, respuesta };
  if (r.status === 429) return { estado: "NO_TRANSMITIDO", motivo: "LIMITE_DE_PETICIONES", reintentarEnSeg: r.reintentarEnSeg ?? 90, respuesta };
  if (r.status === 422) return { estado: "REVISION", sinDocumento: true, motivo: `DATOS_INVALIDOS: ${Object.keys(obj(j.errors)).slice(0, 8).join(", ")}`.slice(0, 300), respuesta };
  if (r.status === 404) return { estado: "REVISION", motivo: `NO_ENCONTRADO: ${mensaje}`.slice(0, 300), respuesta };
  // 400 (número ya validado), 409 (uuid usado), 5xx y cualquier otra cosa: se consulta antes de hacer nada.
  return { estado: "INCIERTA", motivo: `HTTP_${r.status}`, reintentarEnSeg: r.reintentarEnSeg, respuesta };
}

export class ProveedorMatias implements ProveedorFacturacion {
  readonly nombre = "matias" as const;
  constructor(
    private readonly cfg: { url: string; token: string },
    private readonly transporte: Transporte = fetch,
  ) {}

  private llamar(metodo: string, ruta: string, cuerpo?: unknown) {
    return pedir(this.transporte, `${this.cfg.url}${ruta}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${this.cfg.token}`, Accept: "application/json", "Content-Type": "application/json" },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
    });
  }

  construir(e: Emision, opciones: { enviarCorreoProveedor: boolean }) {
    return construirPayloadMatias(e, opciones);
  }

  async emitir(e: Emision, payload: Record<string, unknown>) {
    return interpretarEmisionMatias(await this.llamar("POST", e.tipo === "FACTURA" ? "/invoice" : "/notes/credit", payload));
  }

  async consultar(e: Emision, refs: { cufe: string | null; proveedorRef: string | null }): Promise<ResultadoProveedor> {
    const r = await this.llamar("GET", `/documents/${encodeURIComponent(e.uuid)}`);
    if (r.status === 401 || r.status === 403 || r.status === 402) return { estado: "PAUSAR", motivo: `MATIAS_${r.status}` };
    if (r.status !== 200) return { estado: "INCIERTA", motivo: `CONSULTA_HTTP_${r.status}`, reintentarEnSeg: r.reintentarEnSeg };
    const dato = obj(r.json).dataRecord;
    const respuesta = resumirRespuesta(r.json) as Obj;
    if (dato === null) return { estado: "NO_ENCONTRADO", respuesta };
    const envio = obj(obj(dato).shipping_history ?? dato);
    const cufe = texto(envio.XmlDocumentKey) ?? refs.cufe;
    const numero = texto(envio.document_number);
    if (numero && numero !== `${e.prefijo}${e.numero}` && numero !== String(e.numero)) return { estado: "REVISION", motivo: "NUMERO_NO_COINCIDE_EN_PROVEEDOR", respuesta };
    const proveedorRef = texto(envio.uuid) ?? refs.proveedorRef;
    if (Number(envio.is_valid) === 1 && cufe) return { estado: "VALIDADA", cufe, proveedorRef, respuesta };
    if (!cufe) return { estado: "EN_VALIDACION", proveedorRef, motivo: "SIN_CUFE_AUN", respuesta };
    const s = await this.llamar("POST", `/status/document/${encodeURIComponent(cufe)}`);
    if (s.status !== 200) return { estado: "EN_VALIDACION", cufe, proveedorRef, motivo: `ESTADO_HTTP_${s.status}`, reintentarEnSeg: 300 };
    const dian = obj(obj(s.json).ResponseDian ?? obj(s.json).response);
    const estadoResp = resumirRespuesta(s.json) as Obj;
    if (String(dian.IsValid) === "true" && String(dian.StatusCode) === "00") return { estado: "VALIDADA", cufe, proveedorRef, respuesta: estadoResp };
    if (String(dian.StatusCode) === "99") return { estado: "RECHAZADA", cufe, proveedorRef, motivo: texto(dian.StatusDescription) ?? "RECHAZO_DIAN", respuesta: estadoResp };
    return { estado: "EN_VALIDACION", cufe, proveedorRef, motivo: `STATUS_${String(dian.StatusCode ?? "SIN_CODIGO")}`, reintentarEnSeg: 300, respuesta: estadoResp };
  }

  async archivos(_e: Emision, refs: { cufe: string }, faltan: ClaseArchivo[]): Promise<Archivos> {
    const salida: Archivos = {};
    const id = encodeURIComponent(refs.cufe);
    for (const clase of faltan) {
      const r =
        clase === "pdf"
          ? await this.llamar("POST", `/documents/pdf/${id}?regenerate=0`)
          : clase === "xml"
            ? await this.llamar("GET", `/documents/xml/${id}`)
            : await this.llamar("POST", `/documents/attached/${id}`);
      if (r.status !== 200) continue;
      if (r.json === null) {
        salida[clase] = r.bytes;
        continue;
      }
      const j = obj(r.json);
      const contenido = base64ABuffer(obj(j.pdf).data) ?? base64ABuffer(obj(j.xml).data) ?? base64ABuffer(obj(j.attached).data) ?? base64ABuffer(obj(j.AttachedDocument).data) ?? base64ABuffer(j.data) ?? base64ABuffer(j.XmlBase64Bytes);
      if (contenido) salida[clase] = contenido;
    }
    return salida;
  }

  async consumo(): Promise<ConsumoProveedor | null> {
    const r = await this.llamar("GET", "/memberships/summary");
    if (r.status !== 200) return null;
    const d = obj(obj(r.json).data);
    return { limite: typeof d.limit === "number" ? d.limit : null, consumido: typeof d.consumed === "number" ? d.consumed : null };
  }

  async salud() {
    try {
      return (await this.llamar("GET", "/auth/user")).status === 200;
    } catch {
      return false;
    }
  }
}
