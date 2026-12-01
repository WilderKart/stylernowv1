"use server";

import { createClient } from "@/lib/supabase/server";
import { normalizarTelefonoWhatsApp } from "@/lib/whatsapp-manual/telefono";
import {
  CANCELACION_YA_CANCELADA,
  datosSuficientes,
  PLANTILLAS_POR_DEFECTO,
  renderizarPlantilla,
  TIPOS_MENSAJE,
  validarCuerpoPlantilla,
  variablesDeReserva,
  type TipoMensaje,
  type DatosReservaMensaje,
} from "@/lib/whatsapp-manual/plantillas";
import { ESTADOS_CONTACTO, TIPOS_SIN_RESERVA, tiposPermitidosParaReserva, validarTipoParaReserva, type EstadoContacto } from "@/lib/whatsapp-manual/reglas";

/**
 * Acciones del WhatsApp MANUAL (wa.me). Nada de aquí envía mensajes ni usa la API de WhatsApp: se prepara el texto con datos reales y,
 * si la persona lo pide, se anota un registro MANUAL de contacto. Toda lectura va bajo RLS con la sesión del usuario y toda escritura
 * pasa por funciones SQL que vuelven a verificar rol y negocio (el navegador no decide a qué negocio pertenece nada).
 */

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string };

export interface ContactoRegistrado {
  motivo: TipoMensaje;
  estado: EstadoContacto;
  dia: string;
  actualizadoEn: string;
}

export interface MensajePreparado {
  tipo: TipoMensaje;
  mensaje: string;
  clienteId: string;
  clienteNombre: string;
  negocioId: string;
  reservaId: string | null;
  telefono: { valido: true; e164: string } | { valido: false; mensaje: string };
  /** Datos que no existen y cuya línea se omitió (para avisar al negocio). */
  faltantes: string[];
  plantillaPersonalizada: boolean;
  tiposDisponibles: TipoMensaje[];
  contactos: ContactoRegistrado[];
}

const ERRORES: Record<string, string> = {
  NO_AUTENTICADO: "Tu sesión expiró. Vuelve a iniciar sesión.",
  NO_AUTORIZADO: "No tienes permiso sobre esta reserva o este cliente.",
  RESERVA_NO_ENCONTRADA: "No encontramos esa reserva.",
  CLIENTE_NO_ENCONTRADO: "Ese cliente no pertenece a tu negocio.",
  DATOS_INVALIDOS: "Los datos enviados no son válidos.",
  VARIABLE_NO_VALIDA: "El mensaje usa una variable que no existe.",
  SUSCRIPCION_RESTRINGIDA: "Tu suscripción está restringida: no puedes cambiar plantillas hasta regularizarla.",
};

function traducir(mensaje: string): string {
  const clave = Object.keys(ERRORES).find((k) => mensaje.includes(k));
  return clave ? ERRORES[clave] : "No pudimos completar la operación. Intenta de nuevo.";
}

async function usuarioActual() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("NO_AUTENTICADO");
  return { supabase, userId: user.id };
}

function esTipo(x: unknown): x is TipoMensaje {
  return typeof x === "string" && (TIPOS_MENSAJE as readonly string[]).includes(x);
}
function esEstado(x: unknown): x is EstadoContacto {
  return typeof x === "string" && (ESTADOS_CONTACTO as readonly string[]).includes(x);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Supa = Awaited<ReturnType<typeof createClient>>;

async function cuerpoParaNegocio(supabase: Supa, negocioId: string, tipo: TipoMensaje, canceladaYa: boolean) {
  const { data } = await supabase.from("plantilla_whatsapp_manual").select("cuerpo").eq("negocio_id", negocioId).eq("tipo", tipo).maybeSingle();
  if (data?.cuerpo) return { cuerpo: data.cuerpo, personalizada: true };
  return { cuerpo: tipo === "CANCELACION" && canceladaYa ? CANCELACION_YA_CANCELADA : PLANTILLAS_POR_DEFECTO[tipo], personalizada: false };
}

async function contactosDe(supabase: Supa, filtro: { reservaId: string } | { negocioId: string; clienteId: string }): Promise<ContactoRegistrado[]> {
  let q = supabase.from("contacto_cliente_manual").select("motivo, estado, dia, updated_at").order("updated_at", { ascending: false }).limit(30);
  q = "reservaId" in filtro ? q.eq("reserva_id", filtro.reservaId) : q.eq("negocio_id", filtro.negocioId).eq("cliente_id", filtro.clienteId).is("reserva_id", null);
  const { data } = await q;
  return (data ?? [])
    .filter((c) => esTipo(c.motivo) && esEstado(c.estado))
    .map((c) => ({ motivo: c.motivo as TipoMensaje, estado: c.estado as EstadoContacto, dia: c.dia, actualizadoEn: c.updated_at }));
}

// ── Preparar el mensaje de una reserva ─────────────────────────────────────

export async function prepararMensajeReserva(reservaId: string, tipoSolicitado: string): Promise<Resultado<MensajePreparado>> {
  try {
    if (!UUID.test(reservaId) || !esTipo(tipoSolicitado)) return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    const tipo: TipoMensaje = tipoSolicitado;
    const { supabase } = await usuarioActual();

    // RLS decide si esta persona puede ver la reserva: si no, no hay fila y no se revela nada.
    const { data, error } = await supabase
      .from("reserva")
      .select(
        `id, estado, hora_inicio, negocio_id,
         cliente:cliente_id (id, nombre, telefono),
         sede:sede_id (direccion, ciudad, zona_horaria, latitud, longitud),
         negocio:negocio_id (nombre),
         staff:staff_id (nombre),
         reserva_servicio (servicio:servicio_id (nombre))`
      )
      .eq("id", reservaId)
      .maybeSingle();
    if (error || !data) return { ok: false, error: "No encontramos esa reserva o no tienes permiso para verla." };

    const cliente = data.cliente as unknown as { id: string; nombre: string | null; telefono: string | null } | null;
    const sede = data.sede as unknown as { direccion: string | null; ciudad: string | null; zona_horaria: string | null; latitud: number | null; longitud: number | null } | null;
    const negocio = data.negocio as unknown as { nombre: string | null } | null;
    const staff = data.staff as unknown as { nombre: string | null } | null;
    if (!cliente) return { ok: false, error: "No encontramos al cliente de esta reserva." };

    const regla = validarTipoParaReserva(tipo, data.estado, data.hora_inicio);
    if (!regla.ok) return { ok: false, error: regla.mensaje };

    const datosReserva: DatosReservaMensaje = {
      clienteNombre: cliente.nombre,
      negocioNombre: negocio?.nombre,
      servicios: (data.reserva_servicio ?? []).map((rs) => (rs.servicio as unknown as { nombre: string } | null)?.nombre ?? ""),
      horaInicioISO: data.hora_inicio,
      zonaHoraria: sede?.zona_horaria,
      profesionalNombre: staff?.nombre,
      direccion: sede?.direccion,
      ciudad: sede?.ciudad,
      latitud: sede?.latitud,
      longitud: sede?.longitud,
    };
    const valores = variablesDeReserva(datosReserva);
    const suficiente = datosSuficientes(tipo, valores);
    if (!suficiente.ok) return { ok: false, error: suficiente.mensaje };

    const { cuerpo, personalizada } = await cuerpoParaNegocio(supabase, data.negocio_id, tipo, data.estado === "CANCELADA");
    const render = renderizarPlantilla(cuerpo, valores);
    const tel = normalizarTelefonoWhatsApp(cliente.telefono);

    return {
      ok: true,
      data: {
        tipo,
        mensaje: render.texto,
        clienteId: cliente.id,
        clienteNombre: cliente.nombre ?? "Cliente",
        negocioId: data.negocio_id,
        reservaId: data.id,
        telefono: tel.ok ? { valido: true, e164: tel.e164 } : { valido: false, mensaje: tel.mensaje },
        faltantes: render.faltantes,
        plantillaPersonalizada: personalizada,
        tiposDisponibles: tiposPermitidosParaReserva(data.estado),
        contactos: await contactosDe(supabase, { reservaId: data.id }),
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}

// ── Preparar el mensaje desde la ficha de un cliente (sin reserva) ─────────

export async function prepararMensajeCliente(negocioId: string, clienteId: string, tipoSolicitado: string): Promise<Resultado<MensajePreparado>> {
  try {
    if (!UUID.test(negocioId) || !UUID.test(clienteId) || !esTipo(tipoSolicitado) || !TIPOS_SIN_RESERVA.includes(tipoSolicitado)) {
      return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    }
    const tipo: TipoMensaje = tipoSolicitado;
    const { supabase } = await usuarioActual();

    // El cliente debe ser de ESTE negocio (tiene al menos una reserva en él); RLS además limita lo que esta persona puede leer.
    const { data: vinculo } = await supabase.from("reserva").select("id").eq("negocio_id", negocioId).eq("cliente_id", clienteId).limit(1);
    if (!vinculo || vinculo.length === 0) return { ok: false, error: ERRORES.CLIENTE_NO_ENCONTRADO };

    const [{ data: perfil }, { data: negocio }, { data: sedes }] = await Promise.all([
      supabase.from("perfil").select("id, nombre, telefono").eq("id", clienteId).maybeSingle(),
      supabase.from("negocio").select("nombre").eq("id", negocioId).maybeSingle(),
      supabase
        .from("sede")
        .select("direccion, ciudad, zona_horaria, latitud, longitud")
        .eq("negocio_id", negocioId)
        .eq("cerrada_permanente", false)
        .order("es_principal", { ascending: false })
        .limit(1),
    ]);
    if (!perfil) return { ok: false, error: ERRORES.CLIENTE_NO_ENCONTRADO };
    const sede = sedes?.[0];

    const valores = variablesDeReserva({
      clienteNombre: perfil.nombre,
      negocioNombre: negocio?.nombre,
      direccion: sede?.direccion,
      ciudad: sede?.ciudad,
      latitud: sede?.latitud,
      longitud: sede?.longitud,
    });
    const suficiente = datosSuficientes(tipo, valores);
    if (!suficiente.ok) return { ok: false, error: suficiente.mensaje };

    const { cuerpo, personalizada } = await cuerpoParaNegocio(supabase, negocioId, tipo, false);
    const render = renderizarPlantilla(cuerpo, valores);
    const tel = normalizarTelefonoWhatsApp(perfil.telefono);

    return {
      ok: true,
      data: {
        tipo,
        mensaje: render.texto,
        clienteId: perfil.id,
        clienteNombre: perfil.nombre ?? "Cliente",
        negocioId,
        reservaId: null,
        telefono: tel.ok ? { valido: true, e164: tel.e164 } : { valido: false, mensaje: tel.mensaje },
        faltantes: render.faltantes,
        plantillaPersonalizada: personalizada,
        tiposDisponibles: TIPOS_SIN_RESERVA,
        contactos: await contactosDe(supabase, { negocioId, clienteId }),
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}

// ── Registro MANUAL de contacto ────────────────────────────────────────────

export async function registrarContactoManual(args: {
  reservaId: string | null;
  clienteId: string | null;
  negocioId: string | null;
  motivo: string;
  estado: string;
}): Promise<Resultado<{ id: string }>> {
  try {
    const { reservaId, clienteId, negocioId } = args;
    if (!esTipo(args.motivo) || !esEstado(args.estado)) return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    for (const id of [reservaId, clienteId, negocioId]) if (id !== null && !UUID.test(id)) return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.rpc("whatsapp_manual_registrar_contacto", {
      p_reserva_id: reservaId,
      p_cliente_id: clienteId,
      p_negocio_id: negocioId,
      p_motivo: args.motivo,
      p_estado: args.estado,
    });
    if (error) return { ok: false, error: traducir(error.message) };
    return { ok: true, data: { id: data } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}

/** Para la vista «Por contactar»: el último registro por reserva y motivo. RLS limita lo que cada rol puede ver. */
export async function listarContactosDeReservas(reservaIds: string[]): Promise<Resultado<{ reservaId: string; motivo: TipoMensaje; estado: EstadoContacto; dia: string }[]>> {
  try {
    const ids = [...new Set(reservaIds)].filter((x) => UUID.test(x)).slice(0, 200);
    if (ids.length === 0) return { ok: true, data: [] };
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.from("contacto_cliente_manual").select("reserva_id, motivo, estado, dia").in("reserva_id", ids).order("updated_at", { ascending: false });
    if (error) return { ok: false, error: "No pudimos cargar los contactos registrados." };
    return {
      ok: true,
      data: (data ?? [])
        .filter((c) => c.reserva_id && esTipo(c.motivo) && esEstado(c.estado))
        .map((c) => ({ reservaId: c.reserva_id as string, motivo: c.motivo as TipoMensaje, estado: c.estado as EstadoContacto, dia: c.dia })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}

// ── Plantillas por negocio ─────────────────────────────────────────────────

export async function listarPlantillasWhatsApp(negocioId: string): Promise<Resultado<{ tipo: TipoMensaje; cuerpo: string; personalizada: boolean }[]>> {
  try {
    if (!UUID.test(negocioId)) return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    const { supabase } = await usuarioActual();
    const { data, error } = await supabase.from("plantilla_whatsapp_manual").select("tipo, cuerpo").eq("negocio_id", negocioId);
    if (error) return { ok: false, error: "No pudimos cargar las plantillas." };
    const propias = new Map((data ?? []).filter((p) => esTipo(p.tipo)).map((p) => [p.tipo as TipoMensaje, p.cuerpo]));
    return {
      ok: true,
      data: TIPOS_MENSAJE.map((tipo) => ({ tipo, cuerpo: propias.get(tipo) ?? PLANTILLAS_POR_DEFECTO[tipo], personalizada: propias.has(tipo) })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}

/** cuerpo = null restablece la plantilla por defecto. Solo el dueño (la función SQL lo vuelve a exigir). */
export async function guardarPlantillaWhatsApp(negocioId: string, tipo: string, cuerpo: string | null): Promise<Resultado<null>> {
  try {
    if (!UUID.test(negocioId) || !esTipo(tipo)) return { ok: false, error: ERRORES.DATOS_INVALIDOS };
    if (cuerpo !== null) {
      const v = validarCuerpoPlantilla(cuerpo);
      if (!v.ok) return { ok: false, error: v.error };
    }
    const { supabase } = await usuarioActual();
    const { error } = await supabase.rpc("whatsapp_manual_guardar_plantilla", { p_negocio_id: negocioId, p_tipo: tipo, p_cuerpo: cuerpo });
    if (error) return { ok: false, error: traducir(error.message) };
    return { ok: true, data: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? traducir(e.message) : "Error inesperado." };
  }
}
