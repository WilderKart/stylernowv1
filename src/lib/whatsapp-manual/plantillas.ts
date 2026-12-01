/**
 * Plantillas del flujo manual de WhatsApp. Son texto de ayuda para que el negocio no escriba desde cero: NO son las «plantillas de
 * mensaje» de la API de Meta (esas, con aprobación, siguen en `whatsapp_plantilla` y no se usan en esta fase).
 *
 * Regla de variables: si un dato no existe, NO se deja vacío, «null», «undefined» ni `{placeholder}`: se elimina la LÍNEA que lo usa.
 * Por eso las plantillas por defecto ponen cada dato opcional en su propia línea («Profesional: {profesional}»), y las frases
 * principales solo usan datos que siempre existen ({cliente}, {negocio}).
 */

export const VARIABLES_MANUALES = ["cliente", "negocio", "servicio", "fecha", "hora", "profesional", "direccion", "mapa"] as const;
export type VariableManual = (typeof VARIABLES_MANUALES)[number];

export const TIPOS_MENSAJE = [
  "CONFIRMACION",
  "RECORDATORIO",
  "SOLICITAR_CONFIRMACION",
  "REPROGRAMACION",
  "CANCELACION",
  "UBICACION",
  "AGRADECIMIENTO",
  "SEGUIMIENTO",
  "INFORMACION",
  "PERSONALIZADO",
] as const;
export type TipoMensaje = (typeof TIPOS_MENSAJE)[number];

export interface InfoTipo {
  etiqueta: string;
  /** Texto del botón de acción. */
  accion: string;
  /** Necesita una reserva concreta (fecha, hora, servicio). Los demás se pueden usar desde la ficha del cliente. */
  requiereReserva: boolean;
  /** Variables de las que al menos una debe existir para que el mensaje tenga sentido. */
  requiereAlguna?: VariableManual[];
}

export const INFO_TIPOS: Record<TipoMensaje, InfoTipo> = {
  CONFIRMACION: { etiqueta: "Confirmar reserva", accion: "Confirmar reserva por WhatsApp", requiereReserva: true },
  RECORDATORIO: { etiqueta: "Recordatorio", accion: "Enviar recordatorio por WhatsApp", requiereReserva: true },
  SOLICITAR_CONFIRMACION: { etiqueta: "Pedir confirmación", accion: "Pedir confirmación por WhatsApp", requiereReserva: true },
  REPROGRAMACION: { etiqueta: "Reprogramación", accion: "Coordinar cambio por WhatsApp", requiereReserva: true },
  CANCELACION: { etiqueta: "Cancelación", accion: "Avisar cancelación por WhatsApp", requiereReserva: true },
  UBICACION: { etiqueta: "Ubicación", accion: "Enviar ubicación por WhatsApp", requiereReserva: false, requiereAlguna: ["direccion", "mapa"] },
  AGRADECIMIENTO: { etiqueta: "Agradecimiento", accion: "Agradecer por WhatsApp", requiereReserva: false },
  SEGUIMIENTO: { etiqueta: "Seguimiento", accion: "Hacer seguimiento por WhatsApp", requiereReserva: false },
  INFORMACION: { etiqueta: "Información del negocio", accion: "Enviar información por WhatsApp", requiereReserva: false, requiereAlguna: ["direccion", "mapa"] },
  PERSONALIZADO: { etiqueta: "Mensaje personalizado", accion: "Escribir mensaje por WhatsApp", requiereReserva: false },
};

export const PLANTILLAS_POR_DEFECTO: Record<TipoMensaje, string> = {
  CONFIRMACION: [
    "Hola {cliente} 👋",
    "Te confirmamos tu cita en {negocio}.",
    "Servicio: {servicio}",
    "Fecha: {fecha}",
    "Hora: {hora}",
    "Profesional: {profesional}",
    "Dirección: {direccion}",
    "¡Te esperamos!",
  ].join("\n"),
  RECORDATORIO: [
    "Hola {cliente} 👋",
    "Te recordamos tu próxima cita en {negocio}.",
    "Servicio: {servicio}",
    "Fecha: {fecha}",
    "Hora: {hora}",
    "Profesional: {profesional}",
    "Dirección: {direccion}",
    "Si no puedes asistir, avísanos con tiempo para reprogramar. ¡Te esperamos!",
  ].join("\n"),
  SOLICITAR_CONFIRMACION: [
    "Hola {cliente} 👋",
    "Desde {negocio} queremos confirmar tu asistencia a tu cita.",
    "Servicio: {servicio}",
    "Fecha: {fecha}",
    "Hora: {hora}",
    "Profesional: {profesional}",
    "¿Nos confirmas si puedes asistir? Si necesitas cambiarla, cuéntanos. ¡Gracias!",
  ].join("\n"),
  REPROGRAMACION: [
    "Hola {cliente} 👋",
    "Te escribimos de {negocio} para coordinar un cambio en tu cita.",
    "Servicio: {servicio}",
    "Fecha actual: {fecha}",
    "Hora actual: {hora}",
    "Profesional: {profesional}",
    "¿Qué día y hora te quedan mejor? Quedamos atentos.",
  ].join("\n"),
  CANCELACION: [
    "Hola {cliente},",
    "Te escribimos de {negocio} sobre tu cita.",
    "Servicio: {servicio}",
    "Fecha: {fecha}",
    "Hora: {hora}",
    "Necesitamos coordinar la cancelación de esta cita. Si quieres, te ayudamos a reagendarla. Gracias por tu comprensión.",
  ].join("\n"),
  UBICACION: [
    "Hola {cliente} 👋",
    "Esta es la ubicación de {negocio}.",
    "Dirección: {direccion}",
    "Mapa: {mapa}",
    "¡Te esperamos!",
  ].join("\n"),
  AGRADECIMIENTO: [
    "Hola {cliente} 👋",
    "¡Gracias por visitarnos en {negocio}! Fue un gusto atenderte.",
    "Si quieres volver a reservar, escríbenos cuando quieras.",
  ].join("\n"),
  SEGUIMIENTO: [
    "Hola {cliente} 👋",
    "Desde {negocio} queremos saber cómo te fue con tu servicio. ¿Todo salió como esperabas?",
    "Tu opinión nos ayuda a mejorar. ¡Gracias!",
  ].join("\n"),
  INFORMACION: [
    "Hola {cliente} 👋",
    "Te compartimos la información de {negocio}.",
    "Dirección: {direccion}",
    "Mapa: {mapa}",
    "Quedamos atentos a cualquier pregunta.",
  ].join("\n"),
  PERSONALIZADO: ["Hola {cliente} 👋", ""].join("\n"),
};

/** Variante informativa de CANCELACION cuando la reserva YA está cancelada en StylerNow (si no, es una coordinación). */
export const CANCELACION_YA_CANCELADA = [
  "Hola {cliente},",
  "Te informamos que tu cita en {negocio} quedó cancelada.",
  "Servicio: {servicio}",
  "Fecha: {fecha}",
  "Hora: {hora}",
  "Si quieres reagendarla, escríbenos y con gusto te ayudamos.",
].join("\n");

export type ValoresPlantilla = Partial<Record<VariableManual, string | null | undefined>>;

export interface ResultadoRender {
  texto: string;
  /** Variables conocidas sin dato: su línea se eliminó. */
  faltantes: VariableManual[];
  /** Nombres entre llaves que no existen: su línea se eliminó. */
  desconocidas: string[];
}

function dato(v: string | null | undefined): string | null {
  const t = (v ?? "").toString().trim();
  if (!t || /^(null|undefined|nan)$/i.test(t)) return null;
  return t;
}

const TOKEN = /\{([a-zA-Z_]+)\}/g;

/** Sustituye variables por datos reales. Una línea con alguna variable sin dato (o desconocida) se elimina completa. */
export function renderizarPlantilla(cuerpo: string, valores: ValoresPlantilla): ResultadoRender {
  const faltantes = new Set<VariableManual>();
  const desconocidas = new Set<string>();
  const sustituir = (linea: string): string | null => {
    let completa = true;
    const salida = linea.replace(TOKEN, (_, nombre: string) => {
      const clave = nombre.toLowerCase() as VariableManual;
      if (!(VARIABLES_MANUALES as readonly string[]).includes(clave)) {
        desconocidas.add(nombre);
        completa = false;
        return "";
      }
      const v = dato(valores[clave]);
      if (v === null) {
        faltantes.add(clave);
        completa = false;
        return "";
      }
      return v;
    });
    return completa ? salida : null;
  };

  const lineas = (cuerpo ?? "").replace(/\r\n?/g, "\n").split("\n");
  const resultado: string[] = [];
  for (const l of lineas) {
    const r = sustituir(l);
    if (r !== null) resultado.push(r);
  }
  const texto = resultado.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { texto, faltantes: [...faltantes], desconocidas: [...desconocidas] };
}

/** Variables válidas y sin duplicar nombres desconocidos: para validar una plantilla editada por el negocio antes de guardarla. */
export function validarCuerpoPlantilla(cuerpo: string): { ok: true } | { ok: false; error: string } {
  const t = (cuerpo ?? "").trim();
  if (t.length < 5) return { ok: false, error: "Escribe un mensaje de al menos 5 caracteres." };
  if (t.length > 900) return { ok: false, error: "El mensaje es demasiado largo (máximo 900 caracteres)." };
  const desconocidas = new Set<string>();
  for (const m of t.matchAll(TOKEN)) if (!(VARIABLES_MANUALES as readonly string[]).includes(m[1].toLowerCase())) desconocidas.add(m[1]);
  if (desconocidas.size > 0) {
    return { ok: false, error: `Variable no reconocida: ${[...desconocidas].map((v) => `{${v}}`).join(", ")}. Usa: ${VARIABLES_MANUALES.map((v) => `{${v}}`).join(" ")}.` };
  }
  return { ok: true };
}

// ── Datos de una reserva → variables ────────────────────────────────────────

function espacios(s: string) {
  return s.replace(/[  ]/g, " ");
}

/** «jueves 3 de diciembre» y «2:00 p. m.» en la zona horaria de la sede; con año si no es el actual. */
export function formatearFechaHora(iso: string, zonaHoraria: string | null | undefined, ahora: Date = new Date()): { fecha: string; hora: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const tz = zonaHoraria || "America/Bogota";
  let partes: Intl.DateTimeFormatPart[];
  let hora: string;
  try {
    partes = new Intl.DateTimeFormat("es-CO", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).formatToParts(d);
    hora = espacios(new Intl.DateTimeFormat("es-CO", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d));
  } catch {
    return null;
  }
  const g = (t: string) => partes.find((p) => p.type === t)?.value ?? "";
  const anioCita = g("year");
  const anioHoy = new Intl.DateTimeFormat("es-CO", { timeZone: tz, year: "numeric" }).format(ahora);
  const fecha = `${g("weekday")} ${g("day")} de ${g("month")}${anioCita && anioCita !== anioHoy ? ` de ${anioCita}` : ""}`;
  return { fecha: espacios(fecha), hora: hora.trim() };
}

export interface DatosReservaMensaje {
  clienteNombre?: string | null;
  negocioNombre?: string | null;
  servicios?: string[] | null;
  horaInicioISO?: string | null;
  zonaHoraria?: string | null;
  profesionalNombre?: string | null;
  direccion?: string | null;
  ciudad?: string | null;
  latitud?: number | null;
  longitud?: number | null;
}

/** Saludo natural: se usa solo la primera palabra del nombre («María José Pérez» → «María»). */
export function primerNombre(nombre: string | null | undefined): string | null {
  const n = dato(nombre);
  if (!n) return null;
  return n.split(/\s+/)[0];
}

export function variablesDeReserva(d: DatosReservaMensaje): ValoresPlantilla {
  const fh = d.horaInicioISO ? formatearFechaHora(d.horaInicioISO, d.zonaHoraria) : null;
  const direccion = [dato(d.direccion), dato(d.ciudad)].filter(Boolean).join(", ") || null;
  const tieneCoord = typeof d.latitud === "number" && typeof d.longitud === "number" && Number.isFinite(d.latitud) && Number.isFinite(d.longitud);
  return {
    cliente: primerNombre(d.clienteNombre),
    negocio: dato(d.negocioNombre),
    servicio: (d.servicios ?? []).map((s) => dato(s)).filter(Boolean).join(" + ") || null,
    fecha: fh?.fecha ?? null,
    hora: fh?.hora ?? null,
    profesional: dato(d.profesionalNombre),
    direccion,
    mapa: tieneCoord ? `https://www.google.com/maps/search/?api=1&query=${d.latitud},${d.longitud}` : null,
  };
}

/** ¿El mensaje tiene sentido con los datos disponibles? (p. ej. «Ubicación» sin dirección ni mapa no sirve). */
export function datosSuficientes(tipo: TipoMensaje, valores: ValoresPlantilla): { ok: true } | { ok: false; mensaje: string } {
  const info = INFO_TIPOS[tipo];
  if (info.requiereReserva && (!dato(valores.fecha) || !dato(valores.hora))) {
    return { ok: false, mensaje: "Faltan la fecha o la hora de la reserva para preparar este mensaje." };
  }
  if (info.requiereAlguna && !info.requiereAlguna.some((v) => dato(valores[v]))) {
    return { ok: false, mensaje: "El negocio aún no tiene dirección registrada. Agrégala en la sede o escribe un mensaje personalizado." };
  }
  return { ok: true };
}
