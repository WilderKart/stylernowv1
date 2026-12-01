/**
 * Normalización de teléfonos para el flujo manual de WhatsApp (Click to Chat, `wa.me`).
 *
 * `wa.me` exige el número en formato internacional SOLO con dígitos: sin «+», espacios, guiones ni paréntesis, y sin ceros iniciales.
 * Esta función no prueba que el número exista ni que tenga WhatsApp; solo evita construir enlaces inválidos o con prefijos mal puestos.
 *
 * Reglas:
 *  · Con «+» (o «00») se acepta cualquier país: 8 a 15 dígitos, sin cero inicial.
 *  · Sin «+»: se asume Colombia y solo se acepta un celular (10 dígitos que empiezan por 3) o ese mismo número ya con el 57 (12 dígitos).
 *  · Nunca se agrega el 57 a un número que ya lo trae, ni se «adivina» el país de un número extranjero sin indicativo.
 *  · Los fijos de Colombia (indicativo 60x) se rechazan: WhatsApp se usa con celular.
 */

export type MotivoTelefonoInvalido = "VACIO" | "CARACTERES" | "LONGITUD" | "NO_CELULAR_CO" | "INDICATIVO_DUPLICADO" | "SIN_INDICATIVO";

export type ResultadoTelefono =
  | { ok: true; /** Solo dígitos, con indicativo: lo que va en wa.me/NUMERO. */ digitos: string; /** Formato E.164 con «+». */ e164: string; esColombia: boolean }
  | { ok: false; motivo: MotivoTelefonoInvalido; mensaje: string };

const MENSAJES: Record<MotivoTelefonoInvalido, string> = {
  VACIO: "El cliente no tiene un teléfono registrado.",
  CARACTERES: "El teléfono tiene caracteres que no corresponden a un número.",
  LONGITUD: "El teléfono tiene una cantidad de dígitos que no es válida.",
  NO_CELULAR_CO: "Parece un teléfono fijo o incompleto. Para WhatsApp se necesita un celular (10 dígitos que empieza por 3).",
  INDICATIVO_DUPLICADO: "El indicativo del país aparece repetido en el teléfono.",
  SIN_INDICATIVO: "No se reconoce el país del número. Escríbelo con el indicativo internacional, por ejemplo +1 305 555 0123.",
};

function invalido(motivo: MotivoTelefonoInvalido): ResultadoTelefono {
  return { ok: false, motivo, mensaje: MENSAJES[motivo] };
}

const CELULAR_CO = /^3\d{9}$/;

export function normalizarTelefonoWhatsApp(entrada: string | null | undefined): ResultadoTelefono {
  const crudo = (entrada ?? "").trim();
  if (!crudo) return invalido("VACIO");

  // Solo se toleran separadores habituales; cualquier letra u otro símbolo es un dato mal capturado.
  if (/[^\d+\s().\-–]/.test(crudo)) return invalido("CARACTERES");
  // «+» solo puede ir al inicio.
  if (crudo.lastIndexOf("+") > 0) return invalido("CARACTERES");

  let digitos = crudo.replace(/\D/g, "");
  if (!digitos) return invalido("VACIO");

  let internacional = crudo.startsWith("+");
  if (!internacional && digitos.startsWith("00")) {
    internacional = true;
    digitos = digitos.slice(2);
  }

  if (internacional) {
    if (digitos.startsWith("0") || digitos.length < 8 || digitos.length > 15) return invalido("LONGITUD");
    if (digitos.startsWith("57")) {
      if (digitos.startsWith("5757")) return invalido("INDICATIVO_DUPLICADO");
      if (digitos.length !== 12 || !CELULAR_CO.test(digitos.slice(2))) return invalido("NO_CELULAR_CO");
      return { ok: true, digitos, e164: `+${digitos}`, esColombia: true };
    }
    return { ok: true, digitos, e164: `+${digitos}`, esColombia: false };
  }

  // Sin «+»: se interpreta como Colombia, y solo si encaja de forma inequívoca.
  if (digitos.length === 10) {
    if (!CELULAR_CO.test(digitos)) return invalido(digitos.startsWith("57") || digitos.startsWith("60") ? "NO_CELULAR_CO" : "SIN_INDICATIVO");
    return { ok: true, digitos: `57${digitos}`, e164: `+57${digitos}`, esColombia: true };
  }
  if (digitos.length === 12 && digitos.startsWith("57")) {
    if (!CELULAR_CO.test(digitos.slice(2))) return invalido("NO_CELULAR_CO");
    return { ok: true, digitos, e164: `+${digitos}`, esColombia: true };
  }
  if (digitos.startsWith("5757")) return invalido("INDICATIVO_DUPLICADO");
  if (digitos.length < 8 || digitos.length > 15) return invalido("LONGITUD");
  return invalido("SIN_INDICATIVO");
}
