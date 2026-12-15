import "server-only";

/**
 * Cobro de productos de TAWILSTACK (adicionales: barberos, sedes, Mi Marca, WhatsApp, Ads, futuros) — PREPARADO PARA BOLD, NO ACTIVADO.
 *
 * Mercado Pago está retirado (migración 229). Estos productos se cobrarán únicamente con Bold, igual que la suscripción
 * (`panel/suscripcion/bold-actions.ts`); mientras no se active, cualquier intento de cobro responde con un mensaje claro y no crea
 * ningún pago. Para activarlos: crear el `pago` con pasarela 'BOLD' y llamar a `crearEnlaceBold`/`prepararCobroBold` (lib/pagos/bold),
 * con el flujo, las pruebas y la aprobación de producto correspondientes.
 */
export class CobroNoDisponible extends Error {}

export const MENSAJE_COBRO_BOLD_PENDIENTE = "El pago de este producto con Bold se activará próximamente.";

export interface DatosCobro {
  pagoId: string;
  titulo: string;
  emailPagador?: string | null;
  urlRetorno?: string;
  expiraEn?: string | null;
}

export interface PreferenciaCreada {
  id: string;
  url: string;
}

export async function crearPreferenciaDePago(_datos: DatosCobro): Promise<PreferenciaCreada> {
  void _datos;
  throw new CobroNoDisponible(MENSAJE_COBRO_BOLD_PENDIENTE);
}
