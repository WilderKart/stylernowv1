"use server";

import { boldConfigurado, ErrorBold } from "@/lib/pagos/bold/cliente";
import { prepararEnlaceBold } from "@/lib/pagos/bold/servicio";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";

/**
 * Pago del adicional de facturación electrónica con Bold ($109.900/mes). Todo lo que una barbería le paga a TAWILSTACK va por Bold.
 * El monto, la autorización y la activación los decide la base (`bold_solicitar_pago_fe_adicional`, migración 245) y el estado lo
 * confirma el servidor contra Bold: el navegador solo recibe la URL del enlace. El adicional se activa únicamente con el pago verificado.
 */
export type ResultadoPagoAdicional = { ok: true; url: string; pagoId: string; enProceso?: boolean } | { ok: false; mensaje: string };

const MENSAJES: Record<string, string> = {
  BOLD_NO_DISPONIBLE: "El pago con Bold no está disponible por ahora. Intenta más tarde.",
  BOLD_NO_CONFIGURADO: "El pago con Bold no está disponible por ahora. Intenta más tarde.",
  NO_AUTORIZADO: "Solo el dueño del negocio puede contratar este servicio.",
  NEGOCIO_NO_ACTIVO: "Tu negocio debe estar activo para contratar el servicio.",
  PAIS_SIN_PASARELA: "Bold recibe pagos en pesos colombianos. Escríbele a soporte para pagar desde tu país.",
  ADICIONAL_SUSPENDIDO: "Este servicio está suspendido. Escríbele a soporte.",
  AUN_NO_TOCA_RENOVAR: "Tu servicio está al día. Podrás renovarlo en los 7 días anteriores a su vencimiento.",
  ADDON_SIN_PRECIO: "El servicio no tiene precio publicado en tu país.",
  PAGO_EN_PROCESO_OTRO_PROVEEDOR: "Ya tienes un pago en proceso con otro medio. Espera a que se confirme.",
  DATOS_FISCALES_PENDIENTES: "Completa tus datos de facturación en Plan y facturación antes de pagar.",
};
const traducir = (m: string) => {
  const k = Object.keys(MENSAJES).find((x) => m.includes(x));
  return k ? MENSAJES[k] : "No pudimos iniciar el pago con Bold. Intenta de nuevo en unos minutos.";
};
const urlSitio = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");

export async function iniciarPagoAdicionalFacturacionBold(negocioId: string): Promise<ResultadoPagoAdicional> {
  const id = z.uuid().safeParse(negocioId);
  if (!id.success) return { ok: false, mensaje: "Datos de pago inválidos." };
  if (!boldConfigurado()) return { ok: false, mensaje: MENSAJES.BOLD_NO_CONFIGURADO };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, mensaje: "Inicia sesión de nuevo." };
  const rpc = (supabase as unknown as { rpc: (n: string, a: object) => Promise<{ data: { id: string } | null; error: { message: string } | null }> }).rpc.bind(supabase);
  try {
    for (let intento = 0; intento < 2; intento += 1) {
      const { data: pago, error } = await rpc("bold_solicitar_pago_fe_adicional", { p_negocio_id: id.data });
      if (error) return { ok: false, mensaje: traducir(error.message) };
      if (!pago) return { ok: false, mensaje: "No se pudo iniciar el pago." };
      const { data: negocio } = await supabase.from("negocio").select("nombre").eq("id", id.data).maybeSingle();
      try {
        const e = await prepararEnlaceBold(pago.id, {
          descripcion: `Facturación electrónica StylerNow · ${negocio?.nombre ?? "tu negocio"}`,
          urlRetorno: urlSitio().startsWith("https://") ? `${urlSitio()}/panel/facturacion?desde=pago` : null,
          emailPagador: user.email,
        });
        return { ok: true, url: e.url, pagoId: e.pagoId, enProceso: e.enProceso === true };
      } catch (err) {
        if (err instanceof ErrorBold && err.codigo === "ENLACE_CERRADO" && intento === 0) continue;
        throw err;
      }
    }
    return { ok: false, mensaje: traducir("") };
  } catch (e) {
    const codigo = e instanceof ErrorBold ? e.codigo : e instanceof Error ? e.message : "ERROR";
    console.error("[bold] no se pudo iniciar el pago del adicional", codigo.slice(0, 80));
    return { ok: false, mensaje: traducir(codigo) };
  }
}
