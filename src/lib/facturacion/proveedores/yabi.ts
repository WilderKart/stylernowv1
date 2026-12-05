/**
 * Adaptador de Yabi (NEIA S.A.S.), referencia GraphQL v2 consultada el 2026-12-04.
 *
 * NO PROBADO contra Yabi: no hay cuenta, su gestor respondía 502 y varias guías dicen "EN PROCESO" (anulación, contingencia).
 * Sin webhooks ni clave de idempotencia documentados: número propio + consulta antes de reenviar; "consecutivo usado" = conciliar.
 * Lo que la referencia no permite traducir con certeza lanza EmisionNoTraducible: el documento no se transmite.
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

const IDENTIDAD = { CC: "CC", CE: "CE", NIT: "NIT", PASAPORTE: "P", PPT: "PEP" } as const;
const RESPONSABILIDAD: Record<string, string> = { "O-13": "O_13", "O-15": "O_15", "O-23": "O_23", "O-47": "O_47", "R-99-PN": "R_99_PN" };
const MEDIOS: Record<string, string> = { "10": "CO_10", "42": "CO_42", "47": "CO_47", "48": "CO_48", "49": "CO_49", ZZZ: "CO_ZZZ" };

const SALIDA = "document { uid id documentUid dianState documentStatus { code description } } errors { id type subType message } warnings { id message }";
const MUTACION = {
  createInvoice: `mutation Crear($document: InvoiceInput!) { createInvoice(document: $document) { ${SALIDA} } }`,
  voidInvoice: `mutation Anular($document: VoidInvoiceInput!) { voidInvoice(document: $document) { ${SALIDA} } }`,
  createCreditNote: `mutation Nota($document: CreditNoteInput!) { createCreditNote(document: $document) { ${SALIDA} } }`,
};
const CAMPOS = "uid id documentUid documentStatus { code description }";
const CONSULTA = {
  FACTURA: `query Buscar($query: InvoiceDocumentQueryInput) { invoices(first: 2, query: $query) { ... on InvoiceConnection { edges { node { ${CAMPOS} } } } } }`,
  NOTA_CREDITO: `query Buscar($query: CreditNoteDocumentQueryInput) { creditNotes(first: 2, query: $query) { ... on CreditNoteConnection { edges { node { ${CAMPOS} } } } } }`,
};

export function construirPayloadYabi(e: Emision, unidad: string, opciones: { enviarCorreoProveedor: boolean }): Record<string, unknown> {
  const medio = MEDIOS[e.medio_pago_dian];
  if (!medio) throw new EmisionNoTraducible("MEDIO_DE_PAGO_SIN_EQUIVALENCIA_EN_YABI");
  const a = e.adquirente;
  if (a.tipo_persona === "NATURAL") throw new EmisionNoTraducible("YABI_PERSONA_NATURAL_REQUIERE_NOMBRES_SEPARADOS");
  const lineas = e.lineas.map((l, i) => {
    if (!["94", "ZZ"].includes(l.unidad)) throw new EmisionNoTraducible("UNIDAD_SIN_EQUIVALENCIA_EN_YABI");
    return {
      lineId: i + 1,
      description: { locale: "ES_CO", text: l.descripcion },
      itemDescription: { incomeType: "SELF_OWNED" },
      quantity: String(l.cantidad),
      unitCode: `CO_${l.unidad}`,
      lineExtensionAmount: dinero(l.base),
      price: { priceAmount: dinero(l.precio_unitario), baseQuantity: "1" },
      // Guía de definiciones: los ítems EXCLUIDOS no informan taxDescription.
      ...(l.tratamiento_iva === "EXCLUIDO"
        ? {}
        : { taxDescription: [{ taxName: "CO_01", taxAmount: dinero(l.impuesto), taxSubtotal: [{ taxAmount: dinero(l.impuesto), percent: l.tarifa_iva, taxableAmount: dinero(l.base) }] }] }),
    };
  });
  const gravables = e.lineas.filter((l) => l.tratamiento_iva !== "EXCLUIDO");
  const impuestos = gravables.length
    ? { taxDescription: gravables.map((l) => ({ taxName: "CO_01", taxAmount: dinero(l.impuesto), taxSubtotal: [{ taxAmount: dinero(l.impuesto), percent: l.tarifa_iva, taxableAmount: dinero(l.base) }] })) }
    : {};
  const totales = {
    lineExtensionAmount: dinero(e.totales.base),
    taxExclusiveAmount: dinero(gravables.reduce((s, l) => s + l.base, 0)),
    taxInclusiveAmount: dinero(e.totales.total),
    payableAmount: dinero(e.totales.total),
  };
  const pago = { paymentMeans: [{ paymentMeanCode: medio, paymentMeanId: "CASH" }] };
  const id = { prefix: e.prefijo, number: e.numero };

  if (e.tipo === "NOTA_CREDITO") {
    if (!e.nota) throw new EmisionNoTraducible("NOTA_SIN_FACTURA_ORIGEN");
    const origen = { id: { prefix: e.nota.factura.prefijo, number: e.nota.factura.numero } };
    if (e.nota.motivo === "ANULACION") {
      return { operacion: "voidInvoice", document: { id, invoiceToVoid: origen, reason: { locale: "ES_CO", text: "Anulación por reintegro total" } } };
    }
    return {
      operacion: "createCreditNote",
      document: {
        id, invoiceToModify: origen, organizationalUnitId: unidad, documentLines: lineas, documentTotals: totales, paymentDescription: pago, ...impuestos,
        generalInformation: {
          issueDateTime: `${e.fecha}T${e.hora}`, operationCode: "PARTIAL_REFUND", subtypeCode: "CREDIT_NOTE",
          reasonOfIssuance: { locale: "ES_CO", text: "Devolución parcial" },
          ...(opciones.enviarCorreoProveedor ? { acquirerEmail: a.email } : {}),
        },
      },
    };
  }
  return {
    operacion: "createInvoice",
    document: {
      id, organizationalUnitId: unidad, documentLines: lineas, documentTotals: totales, paymentDescription: pago, ...impuestos,
      generalInformation: {
        currency: e.moneda, issueDateTime: `${e.fecha}T${e.hora}`, operationCode: "STD", subtypeCode: "SALES_INVOICE",
        ...(opciones.enviarCorreoProveedor ? { acquirerEmail: a.email } : {}),
      },
      documentParties: {
        accountingCustomerParty: {
          additionalAccountId: "LEGAL_ENTITY",
          personId: { idType: IDENTIDAD[a.tipo_documento], identifier: a.numero },
          personName: { corporateName: a.razon_social.slice(0, 50) },
          partyTaxScheme: {
            compStringId: { idType: IDENTIDAD[a.tipo_documento], identifier: a.numero },
            registrationName: a.razon_social,
            taxLevelCode: [RESPONSABILIDAD[a.responsabilidad ?? "R-99-PN"] ?? "R_99_PN"],
            taxScheme: "CO_01",
          },
          ...(a.direccion && a.ciudad_dane ? { physicalLocation: { address: a.direccion, country: "CO", city: a.ciudad_dane } } : {}),
        },
      },
    },
  };
}

/** Estado del documento según `documentStatus.code`. Los estados de correo y eventos implican validación previa. */
export function estadoDesdeCodigoYabi(codigo: string | null): ResultadoProveedor["estado"] {
  if (!codigo) return "INCIERTA";
  if (codigo === "DIAN_REJECTED") return "RECHAZADA";
  if (codigo === "YABICO_CREATED" || codigo === "DIAN_VALIDATING") return "EN_VALIDACION";
  if (["DIAN_VALIDATED", "SEND_EMAIL", "SEND_EMAIL_ERROR_RECIPIENT", "MAIL_RECEPTION_ACK"].includes(codigo)) return "VALIDADA";
  return "REVISION";
}

function resultadoDeDocumento(doc: Obj, respuesta: Obj): ResultadoProveedor {
  const estado = obj(doc.documentStatus);
  let r = estadoDesdeCodigoYabi(texto(estado.code));
  const cufe = texto(doc.documentUid);
  if (r === "VALIDADA" && !cufe) r = "EN_VALIDACION";
  return { estado: r, cufe, proveedorRef: texto(doc.uid), motivo: r === "VALIDADA" ? undefined : (texto(estado.description) ?? texto(estado.code) ?? "SIN_ESTADO").slice(0, 300), respuesta };
}

export function interpretarEmisionYabi(r: RespuestaHttp, operacion: string): ResultadoProveedor {
  const j = obj(r.json);
  const respuesta = resumirRespuesta(j) as Obj;
  if (r.status === 401 || r.status === 403 || r.status === 402) return { estado: "PAUSAR", motivo: `YABI_${r.status}`, respuesta };
  if (r.status === 429) return { estado: "NO_TRANSMITIDO", motivo: "LIMITE_DE_PETICIONES", reintentarEnSeg: r.reintentarEnSeg ?? 90, respuesta };
  if (r.status !== 200) return { estado: "INCIERTA", motivo: `HTTP_${r.status}`, respuesta };
  const nodo = obj(obj(j.data)[operacion]);
  const errores = [...(Array.isArray(nodo.errors) ? nodo.errors : []), ...(Array.isArray(j.errors) ? j.errors : [])].map(obj);
  if (errores.length) {
    const ids = errores.map((e) => String(e.id ?? ""));
    const detalle = errores.map((e) => `${e.id ?? ""} ${e.message ?? ""}`.trim()).join(" | ").slice(0, 300);
    if (ids.some((i) => i.startsWith("090"))) return { estado: "PAUSAR", motivo: "YABI_AUTENTICACION", respuesta };
    // Consecutivo ya usado: puede ser nuestro propio envío anterior. Se concilia consultando, nunca se toma otro número.
    if (ids.some((i) => i === "001-DE1" || i === "200-EC1")) return { estado: "INCIERTA", motivo: "CONSECUTIVO_YA_USADO", respuesta };
    if (!nodo.document) return { estado: "REVISION", sinDocumento: true, motivo: `YABI_ERRORES: ${detalle}`.slice(0, 300), respuesta };
  }
  const doc = obj(nodo.document);
  if (!texto(doc.uid) && !texto(doc.documentUid)) return { estado: "INCIERTA", motivo: "RESPUESTA_SIN_DOCUMENTO", respuesta };
  return resultadoDeDocumento(doc, respuesta);
}

export class ProveedorYabi implements ProveedorFacturacion {
  readonly nombre = "yabi" as const;
  constructor(
    private readonly cfg: { url: string; token: string; unidadOrganizacional: string },
    private readonly transporte: Transporte = fetch,
  ) {}

  private graphql(query: string, variables: Record<string, unknown> = {}) {
    return pedir(this.transporte, this.cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.cfg.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
  }

  construir(e: Emision, opciones: { enviarCorreoProveedor: boolean }) {
    return construirPayloadYabi(e, this.cfg.unidadOrganizacional, opciones);
  }

  async emitir(_e: Emision, payload: Record<string, unknown>) {
    const operacion = payload.operacion as keyof typeof MUTACION;
    return interpretarEmisionYabi(await this.graphql(MUTACION[operacion], { document: payload.document }), operacion);
  }

  async consultar(e: Emision, refs: { cufe: string | null; proveedorRef: string | null }): Promise<ResultadoProveedor> {
    const r = await this.graphql(CONSULTA[e.tipo], { query: { and: [{ id: `${e.prefijo}${e.numero}` }] } });
    if (r.status === 401 || r.status === 403) return { estado: "PAUSAR", motivo: `YABI_${r.status}` };
    const j = obj(r.json);
    if (r.status !== 200 || (Array.isArray(j.errors) && j.errors.length)) return { estado: "INCIERTA", motivo: `CONSULTA_FALLIDA_${r.status}` };
    const conexion = obj(obj(j.data)[e.tipo === "FACTURA" ? "invoices" : "creditNotes"]);
    if (!Array.isArray(conexion.edges)) return { estado: "INCIERTA", motivo: "CONSULTA_SIN_LISTADO" };
    if (conexion.edges.length === 0) return { estado: "NO_ENCONTRADO" };
    if (conexion.edges.length > 1) return { estado: "REVISION", motivo: "VARIOS_DOCUMENTOS_CON_EL_MISMO_NUMERO" };
    const nodo = obj(obj(conexion.edges[0]).node);
    // El número solo no prueba que sea nuestro envío (puede haberlo usado otro sistema). Se adopta únicamente si coincide con el
    // identificador que Yabi nos devolvió antes o que una persona verificó en su portal; si no, revisión, sin guardar el ajeno.
    const propio = (!!refs.proveedorRef && texto(nodo.uid) === refs.proveedorRef) || (!!refs.cufe && texto(nodo.documentUid) === refs.cufe);
    if (!propio) return { estado: "REVISION", motivo: "YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA" };
    return resultadoDeDocumento(nodo, resumirRespuesta(j) as Obj);
  }

  async archivos(e: Emision, refs: { proveedorRef: string | null }, faltan: ClaseArchivo[]): Promise<Archivos> {
    if (!refs.proveedorRef) return {};
    const operacion = e.tipo === "FACTURA" ? "invoice" : "creditNote";
    const r = await this.graphql(`query Archivos($uid: UID!) { ${operacion}(uid: $uid) { documentUid files { attachedDocument { data } graphicalRepresentationPdf { data } } } }`, { uid: refs.proveedorRef });
    if (r.status !== 200) return {};
    const files = obj(obj(obj(obj(r.json).data)[operacion]).files);
    const salida: Archivos = {};
    const adjunto = base64ABuffer(obj(files.attachedDocument).data);
    const pdf = base64ABuffer(obj(files.graphicalRepresentationPdf).data);
    if (adjunto) {
      if (faltan.includes("adjunto")) salida.adjunto = adjunto;
      // Yabi entrega el AttachedDocument (XML contenedor con el documento firmado y la respuesta DIAN).
      if (faltan.includes("xml") && adjunto.subarray(0, 64).toString("utf8").trimStart().startsWith("<")) salida.xml = adjunto;
    }
    if (pdf && faltan.includes("pdf")) salida.pdf = pdf;
    return salida;
  }

  async consumo(): Promise<ConsumoProveedor | null> {
    return null; // `accountStatements` existe, pero su forma no está verificada contra una cuenta real.
  }

  async salud() {
    try {
      const r = await this.graphql("query { info { info { version } } }");
      return r.status === 200 && !obj(r.json).errors;
    } catch {
      return false;
    }
  }
}
