import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { problemaDeArchivo, rutaArchivo } from "@/lib/facturacion/archivos";
import { configFacturacion } from "@/lib/facturacion/config";
import { enviarPorResend, redactarCorreoFiscal } from "@/lib/facturacion/correo";
import { construirPayloadMatias, interpretarEmisionMatias, ProveedorMatias } from "@/lib/facturacion/proveedores/matias";
import { resumirRespuesta, type RespuestaHttp } from "@/lib/facturacion/proveedores/http";
import { construirPayloadYabi, estadoDesdeCodigoYabi, interpretarEmisionYabi, ProveedorYabi } from "@/lib/facturacion/proveedores/yabi";
import { MARGEN_NO_ENCONTRADO_MS, procesarColaFiscal, traducirResultado, type DocumentoTomado, type Repositorio, type ResultadoRegistro } from "@/lib/facturacion/servicio";
import { EmisionNoTraducible, type Emision, type ProveedorFacturacion, type ResultadoProveedor } from "@/lib/facturacion/tipos";
import { firmaMatiasValida, firmaResendValida } from "@/lib/facturacion/webhooks";

const emision: Emision = {
  uuid: "0b96bb6e-7dd0-41f0-9a9f-f02f74cac485",
  tipo: "FACTURA",
  entorno: "SANDBOX",
  prefijo: "SETP",
  numero: 990000000,
  resolucion: "18760000001",
  fecha: "2026-12-04",
  hora: "10:00:00",
  moneda: "COP",
  emisor: { nit: "900123456", dv: "8", razon_social: "Emisor de Prueba SAS" },
  adquirente: { tipo_persona: "JURIDICA", tipo_documento: "NIT", numero: "800999888", dv: "1", razon_social: "Barbería <Prueba> SAS", email: "f@t.co", direccion: null, ciudad_dane: null, responsabilidad: null, responsable_iva: false },
  lineas: [{ codigo: "SN-PLAN", descripcion: "Plan Studio (mensual)", unidad: "94", cantidad: 1, precio_unitario: 139900, base: 139900, tratamiento_iva: "EXCLUIDO", tarifa_iva: 0, impuesto: 0 }],
  totales: { base: 139900, impuesto: 0, total: 139900 },
  medio_pago_dian: "48",
  referencia: { pago_id: "11111111-1111-4111-8111-111111111111", transaccion: "7000002" },
};
const gravada: Emision = {
  ...emision,
  lineas: [{ ...emision.lineas[0], base: 117563.03, precio_unitario: 117563.03, tratamiento_iva: "GRAVADO", tarifa_iva: 19, impuesto: 22336.97 }],
  totales: { base: 117563.03, impuesto: 22336.97, total: 139900 },
};
const nota: Emision = { ...emision, tipo: "NOTA_CREDITO", prefijo: "NC", numero: 1, nota: { motivo: "ANULACION", factura: { prefijo: "SETP", numero: 990000000, cufe: "cufe-origen", fecha: "2026-12-01", proveedor_ref: "uid-1" } } };

const http = (status: number, json: unknown): RespuestaHttp => ({ status, json, texto: JSON.stringify(json), bytes: Buffer.from(JSON.stringify(json)) });
const respuestaFetch = (status: number, json: unknown) => vi.fn(async () => new Response(JSON.stringify(json), { status })) as unknown as typeof fetch;

describe("configuración fiscal", () => {
  it("apagada por defecto y sin producción sin autorización expresa", () => {
    expect(configFacturacion({}).activa).toBe(false);
    const base = { BILLING_PROVIDER: "matias", MATIAS_API_URL: "https://api.ejemplo.co/api/ubl2.1", MATIAS_API_TOKEN: "t", BILLING_ENTORNO: "produccion" };
    expect(configFacturacion(base)).toEqual({ activa: false, motivo: "PRODUCCION_NO_AUTORIZADA" });
    expect(configFacturacion({ ...base, VERCEL_ENV: "production" }).activa).toBe(false);
    expect(configFacturacion({ ...base, VERCEL_ENV: "production", BILLING_PRODUCCION_AUTORIZADA: "si" }).activa).toBe(true);
  });
  it("no permite mezclar URL de sandbox y entorno", () => {
    const env = { BILLING_PROVIDER: "matias", MATIAS_API_TOKEN: "t", MATIAS_API_URL: "https://sandbox-api.matias-api.com/api/ubl2.1" };
    expect(configFacturacion(env).activa).toBe(true);
    expect(configFacturacion({ ...env, BILLING_ENTORNO: "produccion", VERCEL_ENV: "production", BILLING_PRODUCCION_AUTORIZADA: "si" }).activa).toBe(false);
  });
  it("proveedor desconocido o sin credenciales no activa nada", () => {
    expect(configFacturacion({ BILLING_PROVIDER: "otro" }).activa).toBe(false);
    expect(configFacturacion({ BILLING_PROVIDER: "yabi" })).toEqual({ activa: false, motivo: "FALTAN_CREDENCIALES_YABI" });
    expect(configFacturacion({ BILLING_PROVIDER: "matias", MATIAS_API_URL: "http://inseguro", MATIAS_API_TOKEN: "t" }).activa).toBe(false);
  });
});

describe("contrato MATIAS", () => {
  it("factura excluida: tipo 7, mismo uuid y número, sin impuestos", () => {
    const p = construirPayloadMatias(emision, { enviarCorreoProveedor: false }) as Record<string, never>;
    expect(p).toMatchObject({ uuid: emision.uuid, type_document_id: 7, operation_type_id: 1, document_number: "990000000", send_email: 0 });
    expect(p).not.toHaveProperty("tax_totals");
    expect(p.payments).toEqual([{ payment_method_id: 1, means_payment_id: 48, value_paid: "139900.00" }]);
    expect(p.legal_monetary_totals).toMatchObject({ tax_exclusive_amount: "0.00", payable_amount: "139900.00" });
  });
  it("gravada: base + IVA concilian con lo cobrado", () => {
    const p = construirPayloadMatias(gravada, { enviarCorreoProveedor: true }) as Record<string, never>;
    expect(p.tax_totals).toEqual([{ tax_id: "1", tax_amount: 22336.97, taxable_amount: 117563.03, percent: 19 }]);
    expect(p.send_email).toBe(1);
  });
  it("nota crédito referencia la factura", () => {
    expect(construirPayloadMatias(nota, { enviarCorreoProveedor: false })).toMatchObject({
      type_document_id: 5, operation_type_id: 12, billing_reference: { number: "SETP990000000", uuid: "cufe-origen" }, discrepancy_response: { response_id: "2" },
    });
  });
  it("no inventa equivalencias", () => {
    expect(() => construirPayloadMatias({ ...emision, medio_pago_dian: "99" }, { enviarCorreoProveedor: false })).toThrow(EmisionNoTraducible);
  });
  it.each([
    ["aceptada", 200, { success: true, XmlDocumentKey: "c1", response: { IsValid: "true", StatusCode: "00" }, warnings: [] }, "VALIDADA"],
    ["HTTP 200 con rechazo DIAN", 200, { success: true, XmlDocumentKey: "c1", response: { IsValid: "false", StatusCode: "99", ErrorMessage: { string: ["FAS01A"] } } }, "RECHAZADA"],
    ["HTTP 200 sin veredicto", 200, { success: true }, "INCIERTA"],
    ["StatusCode 98", 200, { success: true, response: { IsValid: "false", StatusCode: "98" } }, "EN_VALIDACION"],
    ["posiblemente enviado", 500, { code: "DOCUMENT_POSSIBLY_SENT", data: { uuid: "x" } }, "INCIERTA"],
    ["en transmisión", 409, { code: "DOCUMENT_IN_TRANSMISSION" }, "EN_VALIDACION"],
    ["uuid usado", 409, { success: false }, "INCIERTA"],
    ["número ya validado", 400, { success: false, data: { is_valid: 1 } }, "INCIERTA"],
    ["otro contenido", 200, { warnings: [{ code: "ALREADY_AUTHORIZED_OTHER_CONTENT" }] }, "REVISION"],
    ["token vencido", 401, { message: "Unauthenticated." }, "PAUSAR"],
    ["sin cupo", 402, {}, "PAUSAR"],
    ["sin permiso", 403, {}, "PAUSAR"],
    ["JSON inválido", 422, { errors: { "customer.dni": ["x"] } }, "REVISION"],
    ["límite", 429, {}, "NO_TRANSMITIDO"],
    ["503 DIAN", 503, { code: "DIAN_STATUS_UNAVAILABLE" }, "INCIERTA"],
    ["502", 502, null, "INCIERTA"],
  ])("%s → %s", (_n, status, json, esperado) => {
    expect(interpretarEmisionMatias(http(status as number, json)).estado).toBe(esperado);
  });
  it("consulta por uuid: inexistente (200 con null) es NO_ENCONTRADO; validada recupera el CUFE", async () => {
    const m = (json: unknown) => new ProveedorMatias({ url: "https://sandbox-api.matias-api.com/api/ubl2.1", token: "t" }, respuestaFetch(200, json));
    expect((await m({ dataRecord: null }).consultar(emision, { cufe: null, proveedorRef: null })).estado).toBe("NO_ENCONTRADO");
    const r = await m({ dataRecord: { shipping_history: { uuid: "s1", is_valid: 1, XmlDocumentKey: "c9", document_number: "SETP990000000" } } }).consultar(emision, { cufe: null, proveedorRef: null });
    expect(r).toMatchObject({ estado: "VALIDADA", cufe: "c9" });
  });
  it("la respuesta guardada no conserva base64 ni tokens", () => {
    const s = JSON.stringify(resumirRespuesta({ XmlBase64Bytes: "AAAA", pdf: { data: "BBBB" }, access_token: "secreto", ok: 1 }));
    expect(s).not.toMatch(/AAAA|BBBB|secreto/);
  });
});

describe("contrato Yabi", () => {
  it("excluida sin taxDescription; anulación usa voidInvoice", () => {
    const p = construirPayloadYabi(emision, "unidad-1", { enviarCorreoProveedor: false }) as { operacion: string; document: Record<string, never> };
    expect(p.operacion).toBe("createInvoice");
    expect(JSON.stringify(p.document)).not.toContain("taxDescription");
    expect(p.document.id).toEqual({ prefix: "SETP", number: 990000000 });
    expect((construirPayloadYabi(nota, "u", { enviarCorreoProveedor: false }) as { operacion: string }).operacion).toBe("voidInvoice");
  });
  it("persona natural no se traduce sin nombres separados", () => {
    expect(() => construirPayloadYabi({ ...emision, adquirente: { ...emision.adquirente, tipo_persona: "NATURAL" } }, "u", { enviarCorreoProveedor: false })).toThrow(EmisionNoTraducible);
  });
  it("HTTP 200 con errors no es éxito; consecutivo usado se concilia", () => {
    const err = (id: string) => http(200, { data: { createInvoice: { document: null, errors: [{ id, message: "x" }] } } });
    expect(interpretarEmisionYabi(err("001-DT3"), "createInvoice").estado).toBe("REVISION");
    expect(interpretarEmisionYabi(err("001-DE1"), "createInvoice")).toMatchObject({ estado: "INCIERTA", motivo: "CONSECUTIVO_YA_USADO" });
    expect(interpretarEmisionYabi(err("090"), "createInvoice").estado).toBe("PAUSAR");
  });
  it("estados del documento", () => {
    expect(estadoDesdeCodigoYabi("DIAN_VALIDATED")).toBe("VALIDADA");
    expect(estadoDesdeCodigoYabi("DIAN_REJECTED")).toBe("RECHAZADA");
    expect(estadoDesdeCodigoYabi("DIAN_VALIDATING")).toBe("EN_VALIDACION");
    expect(estadoDesdeCodigoYabi("ALGO_NUEVO")).toBe("REVISION");
  });
  it("validación tardía: la consulta la detecta sin webhook", async () => {
    const y = new ProveedorYabi({ url: "https://y.example/api", token: "t", unidadOrganizacional: "u" },
      respuestaFetch(200, { data: { invoices: { edges: [{ node: { uid: "u1", documentUid: "cufe-y", documentStatus: { code: "SEND_EMAIL" } } }] } } }));
    expect(await y.consultar(emision, { cufe: null, proveedorRef: "u1" })).toMatchObject({ estado: "VALIDADA", cufe: "cufe-y" });
    for (const refs of [{ cufe: null, proveedorRef: null }, { cufe: "otro", proveedorRef: "otro" }]) {
      const r = await y.consultar(emision, refs);
      expect(r).toMatchObject({ estado: "REVISION", motivo: "YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA" });
      expect(r.cufe).toBeUndefined();
    }
  });
  it("Yabi no se activa si la URL no declara el mismo entorno", () => {
    const env = { BILLING_PROVIDER: "yabi", YABI_API_URL: "https://y.example/api", YABI_API_TOKEN: "t", YABI_UNIDAD_ORGANIZACIONAL: "u" };
    expect(configFacturacion(env).activa).toBe(false);
    expect(configFacturacion({ ...env, YABI_API_ENTORNO: "produccion" }).activa).toBe(false);
    expect(configFacturacion({ ...env, YABI_API_ENTORNO: "sandbox" }).activa).toBe(true);
    const prod = { ...env, BILLING_ENTORNO: "produccion", VERCEL_ENV: "production", BILLING_PRODUCCION_AUTORIZADA: "si" };
    expect(configFacturacion({ ...prod, YABI_API_ENTORNO: "sandbox" }).activa).toBe(false);
    expect(configFacturacion({ ...prod, YABI_API_ENTORNO: "produccion" }).activa).toBe(true);
  });
});

function repoFalso(doc: Partial<DocumentoTomado> = {}) {
  const registro: ResultadoRegistro[] = [];
  const pasos: string[] = [];
  const base: DocumentoTomado = { id: "d1", negocio_id: "n1", estado: "PENDIENTE", lease_token: "l1", emision: null, cufe: null, proveedor_ref: null, transmitido_at: null, xml_ruta: null, adjunto_ruta: null, pdf_ruta: null, ...doc };
  const repo: Repositorio = {
    tomar: async () => [base],
    preparar: async (_i, _l, _p, reservar) => (reservar && pasos.push("reservar"), { ok: true, emision }),
    marcarTransmision: async () => void pasos.push("marcar"),
    resultado: async (_i, _l, r) => (registro.push(r), r.estado),
    pausar: async (m) => void pasos.push(`pausar:${m}`),
    pendientesArchivos: async () => [],
    guardarArchivo: async (_i, clase) => void pasos.push(`guardar:${clase}`),
  };
  return { repo, registro, pasos };
}
function proveedorFalso(emitir: () => Promise<ResultadoProveedor>, consultar: () => Promise<ResultadoProveedor> = emitir) {
  return { nombre: "matias", construir: () => ({}), emitir: vi.fn(emitir), consultar: vi.fn(consultar), archivos: async () => ({}), consumo: async () => null, salud: async () => true } satisfies ProveedorFacturacion;
}

describe("worker fiscal", () => {
  it("timeout al emitir: marca la transmisión ANTES y queda INCIERTA", async () => {
    const { repo, registro, pasos } = repoFalso();
    const p = proveedorFalso(async () => { throw new Error("timeout"); });
    await procesarColaFiscal({ repo, proveedor: p, entorno: "SANDBOX", enviarCorreoProveedor: false });
    expect(pasos.slice(0, 2)).toEqual(["reservar", "marcar"]);
    expect(registro[0].estado).toBe("INCIERTA");
  });
  it("INCIERTA solo consulta: nunca vuelve a emitir en la misma pasada", async () => {
    const { repo, registro } = repoFalso({ estado: "INCIERTA", emision, transmitido_at: new Date().toISOString() });
    const p = proveedorFalso(async () => ({ estado: "VALIDADA", cufe: "z" }), async () => ({ estado: "NO_ENCONTRADO" }));
    await procesarColaFiscal({ repo, proveedor: p, entorno: "SANDBOX", enviarCorreoProveedor: false });
    expect(p.emitir).not.toHaveBeenCalled();
    expect(registro[0].estado).toBe("INCIERTA");
  });
  it("no encontrado pasado el margen: vuelve a la cola con el mismo número", () => {
    const hace = new Date(Date.now() - MARGEN_NO_ENCONTRADO_MS - 1000).toISOString();
    expect(traducirResultado({ estado: "NO_ENCONTRADO" }, { fase: "CONSULTAR", transmitidoAt: hace, ahora: Date.now() }).estado).toBe("PENDIENTE");
  });
  it("credencial o cupo: pausa la cola", async () => {
    const { repo, pasos } = repoFalso();
    const r = await procesarColaFiscal({ repo, proveedor: proveedorFalso(async () => ({ estado: "PAUSAR", motivo: "MATIAS_402" })), entorno: "SANDBOX", enviarCorreoProveedor: false });
    expect(r.pausada).toBe(true);
    expect(pasos).toContain("pausar:MATIAS_402");
  });
  it("modelo no traducible: no transmite", async () => {
    const { repo, registro, pasos } = repoFalso();
    const p = { ...proveedorFalso(async () => ({ estado: "VALIDADA" })), construir: () => { throw new EmisionNoTraducible("X"); } };
    await procesarColaFiscal({ repo, proveedor: p, entorno: "SANDBOX", enviarCorreoProveedor: false });
    expect(pasos).not.toContain("marcar");
    expect(pasos).not.toContain("reservar");
    expect(registro[0]).toMatchObject({ estado: "REVISION_MANUAL", motivo: "X" });
  });
  it("sin tiempo disponible no transmite nada", async () => {
    const { repo, pasos } = repoFalso();
    await procesarColaFiscal({ repo, proveedor: proveedorFalso(async () => ({ estado: "VALIDADA", cufe: "c" })), entorno: "SANDBOX", enviarCorreoProveedor: false, presupuestoMs: 0 });
    expect(pasos).toEqual([]);
  });
  it("validada con PDF corrupto: no se guarda y no se reemite", async () => {
    const { repo, pasos } = repoFalso();
    const p = proveedorFalso(async () => ({ estado: "VALIDADA", cufe: "c1", archivos: { pdf: Buffer.from("<html>error"), xml: Buffer.from("<Invoice>c1 800999888</Invoice>") } }));
    const r = await procesarColaFiscal({ repo, proveedor: p, entorno: "SANDBOX", enviarCorreoProveedor: false });
    expect(pasos).toContain("guardar:xml");
    expect(pasos).not.toContain("guardar:pdf");
    expect(r.errores.join()).toContain("NO_ES_PDF");
    expect(p.emitir).toHaveBeenCalledTimes(1);
  });
});

describe("archivos y correo", () => {
  it("el XML debe contener el CUFE y el adquirente", () => {
    expect(problemaDeArchivo("xml", Buffer.from("<Invoice>otro 800999888</Invoice>"), emision, "c1")).toBe("EL_XML_NO_CONTIENE_EL_CUFE");
    expect(problemaDeArchivo("xml", Buffer.from("<Invoice>c1 123</Invoice>"), emision, "c1")).toBe("EL_XML_NO_CORRESPONDE_AL_ADQUIRENTE");
    expect(problemaDeArchivo("pdf", Buffer.from("%PDF-1.7"), emision, "c1")).toBeNull();
  });
  it("la ruta la fija el servidor", () => {
    expect(rutaArchivo({ id: "d1", negocio_id: "n1" }, emision, "pdf").ruta).toBe("900123456/SANDBOX/2026/n1/d1/SETP990000000.pdf");
  });
  it("correo con adjuntos, HTML escapado e idempotente; aceptado no es entregado", async () => {
    const c = redactarCorreoFiscal({ id: "d1", cufe: "c1" }, emision, { pdf: Buffer.from("%PDF"), xml: Buffer.from("<a/>") }, 1);
    expect(c.html).toContain("Barbería &lt;Prueba&gt; SAS");
    expect(c.adjuntos.map((a) => a.filename)).toEqual(["SETP990000000.pdf", "SETP990000000.xml"]);
    expect(await enviarPorResend(c, "a@b.co", "k", respuestaFetch(200, { id: "re_1" }))).toEqual({ ok: true, id: "re_1" });
    expect((await enviarPorResend(c, "a@b.co", "k", respuestaFetch(403, { name: "forbidden" }))).ok).toBe(false);
  });
});

describe("correcciones de la reauditoría", () => {
  it("datos inválidos al emitir marcan «sin documento»; al consultar, no", () => {
    for (const r of [interpretarEmisionMatias(http(422, { errors: { x: ["y"] } })), interpretarEmisionYabi(http(200, { data: { createInvoice: { errors: [{ id: "100-X", message: "dato" }] } } }), "createInvoice")]) {
      expect(r).toMatchObject({ estado: "REVISION", sinDocumento: true });
      expect(traducirResultado(r, { fase: "EMITIR", transmitidoAt: null, ahora: 0 }).sin_documento).toBe(true);
      expect(traducirResultado(r, { fase: "CONSULTAR", transmitidoAt: null, ahora: 0 }).sin_documento).toBe(false);
    }
    expect(interpretarEmisionMatias(http(404, {})).sinDocumento).toBeUndefined();
  });
  it("un reenvío pedido por una persona usa otra clave de idempotencia", () => {
    const archivos = { pdf: Buffer.from("%PDF"), xml: Buffer.from("<a/>") };
    const primero = redactarCorreoFiscal({ id: "d1", cufe: "c" }, emision, archivos, 1, 0).claveIdempotencia;
    const reenvio = redactarCorreoFiscal({ id: "d1", cufe: "c" }, emision, archivos, 1, 1).claveIdempotencia;
    expect(primero).not.toBe(reenvio);
  });
});

describe("firmas de webhooks", () => {
  it("MATIAS: cuerpo crudo; manipulado o sin secreto no pasa", () => {
    const cuerpo = '{"type":"document.accepted","data":{"uuid":"a\\/b"}}';
    const firma = createHmac("sha256", "whsec_x").update(cuerpo).digest("hex");
    expect(firmaMatiasValida(cuerpo, firma, "whsec_x")).toBe(true);
    expect(firmaMatiasValida(cuerpo + " ", firma, "whsec_x")).toBe(false);
    expect(firmaMatiasValida(cuerpo, firma, "")).toBe(false);
    expect(firmaMatiasValida(cuerpo, null, "whsec_x")).toBe(false);
  });
  it("Resend: firma y ventana de tiempo", () => {
    const secreto = `whsec_${Buffer.from("clave-de-prueba").toString("base64")}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const firma = `v1,${createHmac("sha256", "clave-de-prueba").update(`id1.${ts}.{}`).digest("base64")}`;
    expect(firmaResendValida("{}", { id: "id1", ts, firma }, secreto)).toBe(true);
    expect(firmaResendValida('{"a":1}', { id: "id1", ts, firma }, secreto)).toBe(false);
    expect(firmaResendValida("{}", { id: "id1", ts, firma }, secreto, Date.now() + 600_000)).toBe(false);
  });
});
