import "server-only";

/**
 * Contrato de pasarela de pago de SUSCRIPCIONES (cobro recurrente). El único proveedor de cobros de TAWILSTACK es Bold
 * (Mercado Pago está retirado, migración 229). Bold API Link cobra por enlace y NO guarda tarjetas ni cobra solo, así que hoy ningún
 * proveedor soporta cobro recurrente; el contrato se conserva para el día en que Bold o un proveedor futuro lo permitan.
 */
export type PasarelaId = "BOLD" | "STRIPE" | "PAYONEER" | "MANUAL";

export type ResultadoPasarela<T = object> = ({ ok: true } & T) | { ok: false; error: string; codigo: string };

export interface ProveedorPago {
  id: PasarelaId;
  /** Hay credenciales y el adaptador está implementado. */
  habilitado(): boolean;
  /** Puede guardar un método de pago y cobrar solo, sin que el usuario intervenga. */
  soportaCobroRecurrente(): boolean;
  registrarMetodoPago(entrada: { token: string; negocioId: string; email: string }): Promise<ResultadoPasarela<{ ref: string }>>;
  cobrarSuscripcion(entrada: {
    ref: string;
    monto: number;
    moneda: string;
    descripcion: string;
    idempotencyKey: string;
  }): Promise<ResultadoPasarela<{ idExterno: string }>>;
}

export const NO_CONFIGURADO = (id: PasarelaId): { ok: false; error: string; codigo: string } => ({
  ok: false,
  codigo: "PROVEEDOR_NO_CONFIGURADO",
  error: `La pasarela ${id} todavía no está habilitada para cobros recurrentes.`,
});
