/**
 * Medios de pago directo de una barbería (migración 229): Nequi, Daviplata, llaves, cuenta bancaria, QR y enlace.
 *
 * Este módulo es PURO (sin acceso a la base ni a la clave): valida, normaliza y enmascara. El cifrado vive en
 * `medios-servidor.ts` porque necesita `PAGOS_CIFRADO_CLAVE`. Aquí nunca se guardan contraseñas, PIN, claves dinámicas
 * ni códigos OTP: solo los datos que el cliente necesita para transferir.
 */

export const TIPOS_MEDIO = ["NEQUI", "DAVIPLATA", "LLAVE", "CUENTA_BANCARIA", "QR", "LINK"] as const;
export type TipoMedio = (typeof TIPOS_MEDIO)[number];

export const TIPOS_LLAVE = ["CELULAR", "CORREO", "DOCUMENTO", "ALFANUMERICA"] as const;
export type TipoLlave = (typeof TIPOS_LLAVE)[number];

export const TIPOS_CUENTA = ["AHORROS", "CORRIENTE"] as const;
export type TipoCuenta = (typeof TIPOS_CUENTA)[number];

export const ETIQUETA_MEDIO: Record<TipoMedio, string> = {
  NEQUI: "Nequi",
  DAVIPLATA: "Daviplata",
  LLAVE: "Llave Bre-B",
  CUENTA_BANCARIA: "Cuenta bancaria",
  QR: "Código QR",
  LINK: "Enlace de pago",
};

/** Lo que escribe el dueño. El campo `valor` es el celular, la llave, el enlace o el número de cuenta según el tipo. */
export interface EntradaMedio {
  tipo: TipoMedio;
  titular?: string;
  valor?: string;
  llaveTipo?: TipoLlave;
  entidad?: string;
  cuentaTipo?: TipoCuenta;
  instrucciones?: string;
}

export type MedioNormalizado =
  | {
      ok: true;
      tipo: TipoMedio;
      titular: string | null;
      /** Dato a cifrar: celular, llave o enlace (null en cuenta bancaria y QR). */
      identificador: string | null;
      /** Dato a cifrar: número de cuenta (solo cuenta bancaria). */
      cuentaNumero: string | null;
      llaveTipo: TipoLlave | null;
      entidad: string | null;
      cuentaTipo: TipoCuenta | null;
      instrucciones: string | null;
      mascara: string;
    }
  | { ok: false; error: string };

const soloDigitos = (s: string) => s.replace(/\D/g, "");
const limpio = (s: string | undefined) => (s ?? "").trim().replace(/\s+/g, " ");

/** Celular colombiano: 10 dígitos que empiezan por 3 (se aceptan +57 / 57 al inicio). */
export function normalizarCelular(valor: string): string | null {
  let d = soloDigitos(valor);
  if (d.length === 12 && d.startsWith("57")) d = d.slice(2);
  return /^3\d{9}$/.test(d) ? d : null;
}

/** «•••• 1234» a partir de los últimos 4 caracteres alfanuméricos. */
export function mascaraUltimos(valor: string, n = 4): string {
  const t = valor.replace(/[^A-Za-z0-9]/g, "");
  return `•••• ${t.slice(-n)}`;
}

/** Correo: primera letra y dominio («j•••@gmail.com»). */
export function mascaraCorreo(correo: string): string {
  const [u, d] = correo.split("@");
  return `${(u ?? "").slice(0, 1)}•••@${d ?? ""}`;
}

/** Enlace: solo el dominio. El enlace completo puede incluir identificadores de cobro. */
export function mascaraEnlace(url: string): string {
  try {
    return `${new URL(url).hostname}/•••`;
  } catch {
    return "enlace";
  }
}

export function normalizarMedio(e: EntradaMedio): MedioNormalizado {
  const titular = limpio(e.titular);
  const instrucciones = limpio(e.instrucciones);
  if (titular.length > 80) return { ok: false, error: "El nombre del titular es demasiado largo (máximo 80 caracteres)." };
  if (instrucciones.length > 500) return { ok: false, error: "Las instrucciones no pueden superar 500 caracteres." };
  const base = { tipo: e.tipo, titular: titular || null, instrucciones: instrucciones || null, identificador: null, cuentaNumero: null, llaveTipo: null, entidad: null, cuentaTipo: null } as const;
  const valor = limpio(e.valor);

  switch (e.tipo) {
    case "NEQUI":
    case "DAVIPLATA": {
      const cel = normalizarCelular(valor);
      if (!cel) return { ok: false, error: `El número de ${ETIQUETA_MEDIO[e.tipo]} debe ser un celular colombiano de 10 dígitos.` };
      return { ok: true, ...base, identificador: cel, mascara: mascaraUltimos(cel) };
    }
    case "LLAVE": {
      const tipoLlave = e.llaveTipo;
      if (!tipoLlave || !TIPOS_LLAVE.includes(tipoLlave)) return { ok: false, error: "Elige el tipo de llave." };
      if (tipoLlave === "CELULAR") {
        const cel = normalizarCelular(valor);
        if (!cel) return { ok: false, error: "La llave de celular debe tener 10 dígitos." };
        return { ok: true, ...base, llaveTipo: tipoLlave, identificador: cel, mascara: mascaraUltimos(cel) };
      }
      if (tipoLlave === "CORREO") {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor) || valor.length > 120) return { ok: false, error: "Escribe un correo válido para la llave." };
        const c = valor.toLowerCase();
        return { ok: true, ...base, llaveTipo: tipoLlave, identificador: c, mascara: mascaraCorreo(c) };
      }
      if (tipoLlave === "DOCUMENTO") {
        const d = soloDigitos(valor);
        if (d.length < 5 || d.length > 15) return { ok: false, error: "El documento debe tener entre 5 y 15 dígitos." };
        return { ok: true, ...base, llaveTipo: tipoLlave, identificador: d, mascara: mascaraUltimos(d) };
      }
      if (!/^[A-Za-z0-9@._-]{4,40}$/.test(valor)) return { ok: false, error: "La llave debe tener entre 4 y 40 caracteres (letras, números, @ . _ -)." };
      return { ok: true, ...base, llaveTipo: tipoLlave, identificador: valor, mascara: mascaraUltimos(valor) };
    }
    case "CUENTA_BANCARIA": {
      const numero = soloDigitos(valor);
      if (numero.length < 6 || numero.length > 24) return { ok: false, error: "El número de cuenta debe tener entre 6 y 24 dígitos." };
      const entidad = limpio(e.entidad);
      if (entidad.length < 2 || entidad.length > 60) return { ok: false, error: "Escribe el banco o entidad de la cuenta." };
      if (!e.cuentaTipo || !TIPOS_CUENTA.includes(e.cuentaTipo)) return { ok: false, error: "Elige si la cuenta es de ahorros o corriente." };
      if (!titular) return { ok: false, error: "Escribe el nombre del titular de la cuenta." };
      return { ok: true, ...base, cuentaNumero: numero, entidad, cuentaTipo: e.cuentaTipo, mascara: `${entidad} ${mascaraUltimos(numero)}` };
    }
    case "LINK": {
      if (valor.length > 300 || !/^https:\/\//i.test(valor)) return { ok: false, error: "El enlace de pago debe empezar por https:// (máximo 300 caracteres)." };
      try {
        new URL(valor);
      } catch {
        return { ok: false, error: "El enlace de pago no es válido." };
      }
      return { ok: true, ...base, identificador: valor, mascara: mascaraEnlace(valor) };
    }
    case "QR":
      return { ok: true, ...base, mascara: "Código QR" };
    default:
      return { ok: false, error: "Tipo de medio de pago no válido." };
  }
}

/** Agrupa el celular para leerlo y copiarlo con comodidad: «300 123 4567». */
export function formatearCelular(c: string): string {
  return /^\d{10}$/.test(c) ? `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6)}` : c;
}

/** Medio tal como lo recibe el CLIENTE de la reserva (ya descifrado en el servidor, solo el medio elegible). */
export interface MedioParaCliente {
  id: string;
  tipo: TipoMedio;
  titular: string | null;
  llaveTipo: TipoLlave | null;
  entidad: string | null;
  cuentaTipo: TipoCuenta | null;
  /** Celular, llave, enlace o número de cuenta, completo: el cliente lo necesita para transferir. */
  dato: string | null;
  qrUrl: string | null;
  instrucciones: string | null;
  mascara: string;
}
