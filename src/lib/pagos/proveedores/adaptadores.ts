import "server-only";
import { NO_CONFIGURADO, type PasarelaId, type ProveedorPago } from "./tipos";

function sinRecurrente(id: PasarelaId, habilitado: () => boolean): ProveedorPago {
  return {
    id,
    habilitado,
    soportaCobroRecurrente: () => false,
    registrarMetodoPago: async () => NO_CONFIGURADO(id),
    cobrarSuscripcion: async () => NO_CONFIGURADO(id),
  };
}

const PROVEEDORES: Record<PasarelaId, ProveedorPago> = {
  // Bold API Link: cobro por enlace, una vez por pago (sin tarjeta guardada ni cobro automático).
  BOLD: sinRecurrente("BOLD", () => Boolean(process.env.BOLD_API_KEY)),
  STRIPE: sinRecurrente("STRIPE", () => false),
  PAYONEER: sinRecurrente("PAYONEER", () => false),
  MANUAL: sinRecurrente("MANUAL", () => false),
};

export function proveedorDe(pasarela: string): ProveedorPago {
  return PROVEEDORES[pasarela as PasarelaId] ?? PROVEEDORES.MANUAL;
}
