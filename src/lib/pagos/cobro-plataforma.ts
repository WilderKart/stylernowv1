import "server-only";

/**
 * Cobro de una barbería a TAWILSTACK (publicidad, Mi Marca, sedes extra, WhatsApp, barberos adicionales): se paga SOLO con Bold.
 * Estos conceptos están apagados por configuración (`lib/alcance/fuera-de-alcance.ts`) y su cobro con Bold todavía no está implementado;
 * al reactivarlos hay que crear aquí el enlace de Bold (ver `lib/pagos/bold/servicio.ts`, como hace el cobro del plan).
 * Mientras tanto este punto único falla con un mensaje claro en vez de abrir otro proveedor.
 */
export class CobroNoDisponible extends Error {}

export interface DatosCobroPlataforma {
  pagoId: string;
  titulo: string;
  emailPagador?: string | null;
  urlRetorno: string;
  expiraEn?: string | null;
}

export async function iniciarCobroPlataforma(d: DatosCobroPlataforma): Promise<{ url: string; id: string }> {
  void d;
  throw new CobroNoDisponible("Este pago con Bold todavía no está habilitado.");
}
