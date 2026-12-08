import "server-only";

/**
 * Funciones fuera del alcance del lanzamiento (punto 4 del programa de cierre).
 *
 * Bloqueadas EN EL SERVIDOR, no solo ocultas en la interfaz: una acción de servidor se puede
 * invocar con un POST directo, así que cada punto de entrada consulta este módulo.
 *
 * Para reactivar una función hay que incluir su nombre en la variable de entorno
 * `STYLERNOW_FUNCIONES_HABILITADAS` (lista separada por comas). Por defecto todas quedan apagadas.
 */
export type FuncionFueraDeAlcance =
  | "COBRO_RESERVAS_MERCADOPAGO"
  | "COMISION_RESERVAS"
  | "PUBLICIDAD"
  | "ADICIONALES"
  | "WHATSAPP_LOTES"
  /** Recordatorios automáticos por correo y push (punto 8): en desarrollo; se activan solo con aprobación del propietario. */
  | "RECORDATORIOS";

export const MENSAJE_NO_DISPONIBLE = "Esta función no está disponible por ahora.";

export class FuncionNoDisponible extends Error {
  constructor(public readonly funcion: FuncionFueraDeAlcance) {
    super(MENSAJE_NO_DISPONIBLE);
  }
}

export function funcionHabilitada(funcion: FuncionFueraDeAlcance, entorno: NodeJS.ProcessEnv = process.env): boolean {
  const lista = (entorno.STYLERNOW_FUNCIONES_HABILITADAS ?? "")
    .split(",")
    .map((v) => v.trim().toUpperCase())
    .filter(Boolean);
  return lista.includes(funcion);
}

export function exigirFuncion(funcion: FuncionFueraDeAlcance, entorno: NodeJS.ProcessEnv = process.env): void {
  if (!funcionHabilitada(funcion, entorno)) throw new FuncionNoDisponible(funcion);
}

const CONCEPTOS_ADICIONALES = new Set(["MI_MARCA", "STAFF_EXTRA", "SEDE_EXTRA"]);
const CONCEPTOS_PUBLICIDAD = new Set(["ADS_RECARGA"]);

/** Eventos del outbox que son recordatorios automáticos (correo/push), apagados hasta que el propietario los active. */
export const EVENTOS_RECORDATORIO = new Set(["RESERVA_RECORDATORIO", "SUSCRIPCION_PRUEBA_POR_TERMINAR"]);

export function recordatorioRetenido(evento: string, entorno: NodeJS.ProcessEnv = process.env): boolean {
  return EVENTOS_RECORDATORIO.has(evento) && !funcionHabilitada("RECORDATORIOS", entorno);
}

/** Qué función fuera de alcance representa un cobro, según su tipo y su concepto; null si está permitido. */
export function funcionDeCobro(tipo: string, concepto: string | null | undefined): FuncionFueraDeAlcance | null {
  if (tipo === "SENA" || tipo === "SALDO") return "COBRO_RESERVAS_MERCADOPAGO";
  const c = (concepto ?? "").toUpperCase();
  if (CONCEPTOS_ADICIONALES.has(c)) return "ADICIONALES";
  if (CONCEPTOS_PUBLICIDAD.has(c)) return "PUBLICIDAD";
  return null;
}
