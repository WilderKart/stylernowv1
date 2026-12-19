/** Códigos de error de las RPC de pagos directos → mensajes en español (Colombia). */
export const MENSAJES_PAGOS_DIRECTOS: Record<string, string> = {
  NO_AUTENTICADO: "Inicia sesión para continuar.",
  NO_AUTORIZADO: "No tienes permiso para esta acción. Solo el dueño del negocio puede hacerla.",
  RESERVA_NO_ENCONTRADA: "No encontramos esa reserva.",
  RESERVA_NO_PAGABLE: "La reserva expiró o ya cambió de estado. Elige un horario de nuevo.",
  RESERVA_NO_ANULABLE: "Solo se puede anular una cita confirmada que aún no ha ocurrido.",
  RESERVA_NO_COMPLETADA: "Esta acción es para citas ya completadas. Antes de la cita usa «Anular cita».",
  PAGO_NO_ENCONTRADO: "No encontramos ese pago.",
  PAGO_NO_VERIFICABLE: "Este pago ya no se puede verificar.",
  PAGO_NO_ANULABLE: "Solo se anula una cita cuyo pago está por revisar. Si ya lo verificaste, no aplica.",
  PAGO_YA_RECHAZADO: "Este pago ya estaba marcado como no recibido.",
  PAGO_YA_REGISTRADO: "Esta cita ya tiene un comprobante registrado.",
  PAGO_DIRECTO_NO_DISPONIBLE: "Este negocio no tiene activados los pagos directos.",
  INFO_PAGO_DIRECTO_NO_ACEPTADA: "Debes aceptar la información importante del pago directo para continuar.",
  MONTO_INVALIDO: "El monto no es válido.",
  MONTO_MENOR_AL_ANTICIPO: "El monto es menor al anticipo que pide el negocio.",
  COMPROBANTE_INVALIDO: "El comprobante no es válido. Sube de nuevo la captura.",
  COMPROBANTE_NO_ENCONTRADO: "No encontramos el comprobante que subiste. Súbelo de nuevo.",
  COMPROBANTE_DUPLICADO: "Ese comprobante ya se usó en otra cita. Sube el comprobante de tu transferencia.",
  HORARIO_NO_DISPONIBLE: "Ese horario ya no está disponible. Elige otro.",
  MOTIVO_OBLIGATORIO: "Escribe un motivo de al menos 10 caracteres.",
  TIPO_INVALIDO: "Ese tipo de ajuste no aplica con el monto indicado.",
  CLIENTE_NO_ENCONTRADO: "Ese cliente no tiene historial en tu negocio.",
  MEDIO_REQUERIDO: "Elige con qué medio pagaste (Nequi, llave, cuenta…).",
  MEDIO_NO_DISPONIBLE: "Ese medio de pago ya no está disponible. Elige otro.",
  REFERENCIA_INVALIDA: "La referencia de la transacción no es válida (4 a 40 letras o números).",
  PERMISO_SOLO_PROPIETARIO: "Solo el propietario puede conceder este permiso.",
  PERMISO_NO_AUTOCONCEDIBLE: "Nadie puede concederse este permiso a sí mismo.",
  PERMISO_SOLO_ADMIN_O_GUARDIAN: "Este permiso solo aplica a administradores y guardianes.",
  VINCULO_NO_ACTIVO: "El integrante debe estar activo para recibir este permiso.",
  TIPO_PAGO_INVALIDO: "Elige si pagas solo el anticipo o el total.",
  REQUIERE_REVISION_MONTO: "El importe que informó el cliente es distinto al esperado. Solo el propietario puede resolverlo con «Resolver diferencia».",
  MOTIVO_REQUERIDO: "Escribe el motivo (entre 10 y 300 caracteres).",
  MONTO_INFERIOR_AL_ANTICIPO: "El monto recibido es menor al anticipo mínimo: no se puede confirmar la reserva.",
  MONTO_SUPERIOR_AL_TOTAL: "El monto recibido supera el total del servicio.",
  REVISION_EN_CURSO: "Otra persona ya está revisando este pago.",
  SUSCRIPCION_RESTRINGIDA: "Tu suscripción no permite esta acción en este momento.",
};

export function traducirErrorPagos(mensaje: string): string {
  const clave = Object.keys(MENSAJES_PAGOS_DIRECTOS).find((k) => mensaje.includes(k));
  return clave ? MENSAJES_PAGOS_DIRECTOS[clave] : "No pudimos completar la acción. Intenta de nuevo.";
}
