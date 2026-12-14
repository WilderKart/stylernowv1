"use server";

import { boldConfigurado, ErrorBold } from "@/lib/pagos/bold/cliente";
import { adminBold, confirmarCobroBold, consultadoRecientemente, prepararEnlaceBold, registroPorPago } from "@/lib/pagos/bold/servicio";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";

/**
 * Pago del plan con Bold (API Link de Pagos). Mercado Pago sigue en `actions.ts`, sin cambios.
 * El monto, el plan y la autorización los decide la base (`bold_solicitar_pago_plan`, con la sesión de la persona);
 * el estado lo decide Bold y lo confirma el servidor. Nada de esto sale del navegador.
 */

export type ResultadoPagoBold = { ok: true; url: string; pagoId: string; enProceso?: boolean } | { ok: false; mensaje: string };

const MENSAJES: Record<string, string> = {
  BOLD_NO_DISPONIBLE: "El pago con Bold no está disponible por ahora. Usa otro medio de pago.",
  NO_AUTORIZADO: "No tienes permiso sobre este negocio.",
  NEGOCIO_NO_ACTIVO: "Tu negocio debe estar activo para pagar un plan.",
  SUSCRIPCION_CANCELADA: "Tu suscripción está cancelada. Escríbele a soporte para reactivarla.",
  SUSPENDIDA_POR_INFRACCION: "Tu cuenta está suspendida por una revisión. Escríbele a soporte.",
  ACTIVACION_MANUAL_VIGENTE: "Tu plan lo activó el equipo de StylerNow. Cuando termine esa activación podrás pagarlo aquí.",
  AUN_NO_TOCA_RENOVAR: "Podrás renovar tu plan en los 7 días anteriores a su vencimiento.",
  PLAN_REQUERIDO: "Elige un plan para continuar.",
  CICLO_INVALIDO: "Elige facturación mensual o anual.",
  PAIS_SIN_PASARELA: "Bold recibe pagos en pesos colombianos. Escríbele a soporte para pagar desde tu país.",
  PAGO_SUSCRIPCION_EN_PROCESO: "Ya tienes un pago de suscripción en proceso. Espera a que se confirme.",
  PAGO_EN_PROCESO_OTRO_PROVEEDOR: "Ya tienes un pago en proceso con otro medio. Espera a que se confirme o se cierre.",
  PLAN_SIN_PRECIO: "Ese plan no tiene precio publicado en tu país.",
  PLAN_REQUIERE_COTIZACION: "Ese plan se cotiza directamente con el equipo de StylerNow.",
  MONTO_INVALIDO: "No se pudo calcular el monto a cobrar.",
  DATOS_FISCALES_PENDIENTES: "Completa tus datos de facturación en Plan y facturación antes de pagar.",
  BOLD_NO_CONFIGURADO: "El pago con Bold no está disponible por ahora. Usa otro medio de pago.",
};

function traducir(mensaje: string): string {
  const clave = Object.keys(MENSAJES).find((k) => mensaje.includes(k));
  return clave ? MENSAJES[clave] : "No pudimos iniciar el pago con Bold. Intenta de nuevo en unos minutos.";
}

function urlSitio() {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

const planSchema = z.enum(["ESSENTIAL", "STUDIO", "PRESTIGE", "SIGNATURE"]);
const cicloSchema = z.enum(["MENSUAL", "ANUAL"]);

/** ¿Se muestra el botón de Bold? Solo informativo para la pantalla: el servidor vuelve a validar al cobrar. */
export async function boldDisponible(): Promise<boolean> {
  if (!boldConfigurado()) return false;
  try {
    const supabase = await createClient();
    const { data } = await (supabase as unknown as { rpc: (n: string) => Promise<{ data: unknown }> }).rpc("bold_habilitado");
    return data === true;
  } catch {
    return false;
  }
}

export async function iniciarPagoPlanBold(negocioId: string, planCodigo?: string, ciclo?: string): Promise<ResultadoPagoBold> {
  const idOk = z.uuid().safeParse(negocioId);
  const planOk = planCodigo === undefined ? { success: true as const, data: undefined } : planSchema.safeParse(planCodigo);
  const cicloOk = ciclo === undefined ? { success: true as const, data: undefined } : cicloSchema.safeParse(ciclo);
  if (!idOk.success || !planOk.success || !cicloOk.success) return { ok: false, mensaje: "Datos de pago inválidos." };
  if (planOk.data === "SIGNATURE") return { ok: false, mensaje: MENSAJES.PLAN_REQUIERE_COTIZACION };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, mensaje: "Inicia sesión de nuevo." };

  const rpc = (supabase as unknown as {
    rpc: (n: string, a: object) => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
  }).rpc.bind(supabase);
  const solicitar = () => rpc("bold_solicitar_pago_plan", { p_negocio_id: idOk.data, p_plan_codigo: planOk.data ?? null, p_ciclo: cicloOk.data ?? null });

  try {
    for (let intento = 0; intento < 2; intento += 1) {
      const { data: pago, error } = await solicitar();
      if (error) return { ok: false, mensaje: traducir(error.message) };
      if (!pago) return { ok: false, mensaje: "No se pudo iniciar el pago." };
      const { data: negocio } = await supabase.from("negocio").select("nombre").eq("id", idOk.data).maybeSingle();
      try {
        const e = await prepararEnlaceBold(pago.id, {
          descripcion: `Plan StylerNow${planOk.data ? ` ${planOk.data}` : ""} · ${negocio?.nombre ?? "tu negocio"}`,
          urlRetorno: urlSitio().startsWith("https://") ? `${urlSitio()}/panel/suscripcion?desde=pago&pasarela=bold` : null,
          emailPagador: user.email,
        });
        return { ok: true, url: e.url, pagoId: e.pagoId, enProceso: e.enProceso === true };
      } catch (err) {
        // El cobro anterior ya no tenía enlace vigente (vencido o rechazado): se cerró y se crea uno nuevo, una sola vez.
        if (err instanceof ErrorBold && err.codigo === "ENLACE_CERRADO" && intento === 0) continue;
        throw err;
      }
    }
    return { ok: false, mensaje: "No pudimos iniciar el pago con Bold. Intenta de nuevo en unos minutos." };
  } catch (e) {
    const codigo = e instanceof ErrorBold ? e.codigo : e instanceof Error ? e.message : "ERROR";
    console.error("[bold] no se pudo iniciar el pago", codigo.slice(0, 80));
    return { ok: false, mensaje: traducir(codigo) };
  }
}

export type EstadoPagoBold = { estado: "SIN_PAGO" | "PENDIENTE" | "APROBADO" | "RECHAZADO" | "EN_REVISION" };

/** Sondeo del modal: la lectura pasa por RLS (solo cobros de tu negocio) y Bold confirma el estado. */
export async function consultarEstadoPagoBold(pagoId: string): Promise<EstadoPagoBold> {
  const id = z.uuid().safeParse(pagoId);
  if (!id.success) return { estado: "SIN_PAGO" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { estado: "SIN_PAGO" };
  const leer = async () => (await supabase.from("pago").select("estado, pasarela").eq("id", id.data).maybeSingle()).data;
  let pago = await leer();
  if (!pago || pago.pasarela !== "BOLD") return { estado: "SIN_PAGO" };
  let enRevision = false;
  if (pago.estado === "PENDIENTE" || pago.estado === "RECHAZADO") {
    try {
      // Freno del lado del servidor: varias pestañas o un cliente alterado no pueden martillar la API de Bold.
      const reg = await registroPorPago(adminBold(), id.data);
      if (reg && consultadoRecientemente(reg)) return { estado: pago.estado === "RECHAZADO" ? "RECHAZADO" : "PENDIENTE" };
      const { resultado } = await confirmarCobroBold(id.data);
      enRevision = resultado.estado === "REQUIERE_REVISION";
      pago = (await leer()) ?? pago;
    } catch (e) {
      console.error("[bold] no se pudo reconciliar el cobro", e instanceof ErrorBold ? e.codigo : "ERROR");
    }
  }
  if (pago.estado === "APROBADO") return { estado: "APROBADO" };
  if (enRevision) return { estado: "EN_REVISION" };
  if (pago.estado === "RECHAZADO") return { estado: "RECHAZADO" };
  return { estado: "PENDIENTE" };
}
