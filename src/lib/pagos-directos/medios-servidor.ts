import "server-only";

import { cifrar, descifrar } from "@/lib/pagos/cifrado";
import type { MedioNormalizado, MedioParaCliente, TipoCuenta, TipoLlave, TipoMedio } from "./medios";

/** Columnas de `negocio_medio_pago` listas para insertar/actualizar a partir de un medio ya validado. */
export function filaDeMedio(m: Extract<MedioNormalizado, { ok: true }>) {
  return {
    tipo: m.tipo,
    titular: m.titular,
    llave_tipo: m.llaveTipo,
    entidad: m.entidad,
    cuenta_tipo: m.cuentaTipo,
    identificador_cifrado: m.identificador ? cifrar(m.identificador) : null,
    cuenta_numero_cifrado: m.cuentaNumero ? cifrar(m.cuentaNumero) : null,
    mascara: m.mascara,
    instrucciones: m.instrucciones,
  };
}

/** Forma de cada medio que devuelve la RPC `medios_pago_para_reserva` (datos sensibles aún cifrados). */
export interface MedioCifradoRpc {
  id: string;
  tipo: TipoMedio;
  titular: string | null;
  llave_tipo: TipoLlave | null;
  entidad: string | null;
  cuenta_tipo: TipoCuenta | null;
  identificador_cifrado: string | null;
  cuenta_numero_cifrado: string | null;
  mascara: string | null;
  qr_path: string | null;
  instrucciones: string | null;
}

/**
 * Descifra los medios de UNA reserva del propio cliente (la RPC ya comprobó que la reserva es suya). Si un dato no se
 * puede descifrar (clave rotada o dato alterado) ese medio se omite: el cliente nunca recibe texto roto ni cifrado.
 */
export function medioParaCliente(m: MedioCifradoRpc, qrUrl: string | null): MedioParaCliente | null {
  try {
    const dato = m.tipo === "CUENTA_BANCARIA" ? (m.cuenta_numero_cifrado ? descifrar(m.cuenta_numero_cifrado) : null) : m.identificador_cifrado ? descifrar(m.identificador_cifrado) : null;
    if (m.tipo !== "QR" && !dato) return null;
    return {
      id: m.id,
      tipo: m.tipo,
      titular: m.titular,
      llaveTipo: m.llave_tipo,
      entidad: m.entidad,
      cuentaTipo: m.cuenta_tipo,
      dato,
      qrUrl,
      instrucciones: m.instrucciones,
      mascara: m.mascara ?? "",
    };
  } catch (e) {
    console.error("[medios-pago] no se pudo descifrar un medio", m.id, e instanceof Error ? e.message : "error");
    return null;
  }
}
