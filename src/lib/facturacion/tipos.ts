/**
 * Modelo NEUTRAL de facturación. Nada de aquí depende de MATIAS ni de Yabi: los códigos propios de cada proveedor viven solo en
 * su adaptador. La "emisión" la construye y congela la base (`fiscal_preparar`, migración 221).
 */
export type NombreProveedor = "matias" | "yabi";
export type EntornoFiscal = "SANDBOX" | "PRODUCCION";
export type TratamientoIva = "GRAVADO" | "EXENTO" | "EXCLUIDO";

export interface Adquirente {
  tipo_persona: "NATURAL" | "JURIDICA";
  tipo_documento: "NIT" | "CC" | "CE" | "PASAPORTE" | "PPT";
  numero: string;
  dv: string | null;
  razon_social: string;
  email: string;
  direccion: string | null;
  ciudad_dane: string | null;
  responsabilidad: string | null;
  responsable_iva: boolean | null;
}

export interface LineaEmision {
  codigo: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precio_unitario: number;
  base: number;
  tratamiento_iva: TratamientoIva;
  tarifa_iva: number;
  impuesto: number;
  periodo_desde?: string;
  periodo_hasta?: string;
}

export interface Emision {
  uuid: string;
  tipo: "FACTURA" | "NOTA_CREDITO";
  entorno: EntornoFiscal;
  prefijo: string;
  numero: number;
  resolucion: string;
  fecha: string;
  hora: string;
  moneda: "COP";
  emisor: { nit: string; dv: string; razon_social: string };
  adquirente: Adquirente;
  lineas: LineaEmision[];
  totales: { base: number; impuesto: number; total: number };
  medio_pago_dian: string;
  referencia: { pago_id: string; transaccion: string };
  nota?: {
    motivo: "ANULACION" | "DEVOLUCION_PARCIAL";
    factura: { prefijo: string; numero: number; cufe: string; fecha: string; proveedor_ref: string | null };
  };
}

export type ClaseArchivo = "xml" | "adjunto" | "pdf";
export type Archivos = Partial<Record<ClaseArchivo, Buffer>>;

/**
 * Resultado SEMÁNTICO de hablar con un proveedor (un HTTP 200 no basta).
 * NO_TRANSMITIDO: consta que no salió. INCIERTO: pudo salir; solo se puede consultar. PAUSAR: credencial, cupo o permiso.
 */
export type EstadoProveedor =
  | "VALIDADA"
  | "RECHAZADA"
  | "EN_VALIDACION"
  | "INCIERTA"
  | "NO_ENCONTRADO"
  | "NO_TRANSMITIDO"
  | "PAUSAR"
  | "REVISION";

export interface ResultadoProveedor {
  estado: EstadoProveedor;
  cufe?: string | null;
  proveedorRef?: string | null;
  motivo?: string;
  reintentarEnSeg?: number;
  /** Respuesta sin archivos en base64 ni credenciales, para auditoría. */
  respuesta?: Record<string, unknown>;
  archivos?: Archivos;
  /** El proveedor rechazó ESTA petición sin crear documento (p. ej. datos inválidos): permite corregir tras confirmarlo. */
  sinDocumento?: boolean;
}

export interface ConsumoProveedor {
  limite: number | null;
  consumido: number | null;
}

export interface ProveedorFacturacion {
  readonly nombre: NombreProveedor;
  /** Avisa si el modelo no puede traducirse fielmente a este proveedor (antes de transmitir). */
  construir(emision: Emision, opciones: { enviarCorreoProveedor: boolean }): Record<string, unknown>;
  emitir(emision: Emision, payload: Record<string, unknown>): Promise<ResultadoProveedor>;
  consultar(emision: Emision, refs: { cufe: string | null; proveedorRef: string | null }): Promise<ResultadoProveedor>;
  archivos(emision: Emision, refs: { cufe: string; proveedorRef: string | null }, faltan: ClaseArchivo[]): Promise<Archivos>;
  consumo(): Promise<ConsumoProveedor | null>;
  salud(): Promise<boolean>;
}

/** El modelo no se puede traducir: nunca se transmite algo inventado. */
export class EmisionNoTraducible extends Error {}
