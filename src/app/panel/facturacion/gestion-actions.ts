"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

/** Gestión de documentos: búsqueda con filtros, detalle con historial y reenvío de correo. La autorización la impone la base (migración 246). */
export interface Filtros { desde?: string; hasta?: string; estado?: string; tipo?: string; numero?: string; cufe?: string; cliente?: string; sede_id?: string; profesional_id?: string; medio_pago?: string }
export interface FilaDocumento {
  id: string; tipo: string; estado: string; prefijo: string | null; consecutivo: number | null; numero_interno: number | null; cufe: string | null; motivo_rechazo: string | null;
  totales: { total?: number; base?: number; iva?: number }; comprador: { razon_social?: string; numero?: string; email?: string; tipo_documento?: string } | null;
  created_at: string; aceptada_at: string | null; reserva_id: string; sede_id: string; origen: string; medios_pago: Array<{ medio: string; monto: number }>;
  correo: { estado: string; enviado_at: string | null; destinatario: string } | null;
}
export interface PaginaDocumentos { total: number; pagina: number; tam: number; filas: FilaDocumento[] }
export interface DetalleDocumento { eventos: Array<{ evento: string; estado_resultante: string | null; created_at: string; detalle: Record<string, unknown> }>; correos: Array<{ id: string; tipo: string; estado: string; destinatario: string; created_at: string; enviado_at: string | null; ultimo_error: string | null }>; tieneXml: boolean }
type R<T> = { ok: true; data: T } | { ok: false; error: string };
const MENSAJES: Record<string, string> = {
  NO_AUTORIZADO: "No tienes permiso para esta operación.", DOCUMENTO_NO_ACEPTADO: "Solo se reenvían facturas aceptadas por la DIAN.",
  CORREO_INVALIDO: "El correo no es válido.", LIMITE_REENVIOS: "Ya se hicieron 5 reenvíos hoy para este documento.", DOCUMENTO_NO_ENCONTRADO: "No encontramos ese documento.",
};
const traducir = (m: string) => Object.entries(MENSAJES).find(([k]) => m.includes(k))?.[1] ?? "No se pudo completar la operación. Intenta de nuevo.";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

function limpiar(f: Filtros): Filtros {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(f)) if (typeof v === "string" && v.trim()) o[k] = v.trim().slice(0, 80);
  return o;
}

export async function buscarDocumentos(negocioId: string, filtros: Filtros, pagina: number, orden: "fecha" | "total" | "estado", dir: "asc" | "desc"): Promise<R<PaginaDocumentos>> {
  const supabase = (await createClient()) as Db;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Inicia sesión para continuar." };
  const { data, error } = await supabase.rpc("fe_documentos_buscar", { p_negocio_id: negocioId, p_filtros: limpiar(filtros), p_pagina: Math.max(1, Math.floor(pagina)), p_tam: 25, p_orden: orden, p_dir: dir });
  if (error) return { ok: false, error: traducir(String(error.message)) };
  return { ok: true, data: data as PaginaDocumentos };
}

export async function detalleDocumento(documentoId: string): Promise<R<DetalleDocumento>> {
  const supabase = (await createClient()) as Db;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Inicia sesión para continuar." };
  const [ev, co, d] = await Promise.all([
    supabase.from("fe_documento_evento").select("evento, estado_resultante, created_at, detalle").eq("documento_id", documentoId).order("created_at", { ascending: true }).limit(100),
    supabase.from("fe_correo").select("id, tipo, estado, destinatario, created_at, enviado_at, ultimo_error").eq("documento_id", documentoId).order("created_at", { ascending: false }).limit(20),
    supabase.from("fe_documento").select("estado").eq("id", documentoId).maybeSingle(),
  ]);
  if (!d.data) return { ok: false, error: MENSAJES.DOCUMENTO_NO_ENCONTRADO };
  return { ok: true, data: { eventos: ev.data ?? [], correos: co.data ?? [], tieneXml: d.data.estado === "ACEPTADA" } };
}

export async function reenviarFactura(documentoId: string, destinatario?: string): Promise<R<{ destinatario: string }>> {
  const supabase = (await createClient()) as Db;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Inicia sesión para continuar." };
  const { data, error } = await supabase.rpc("fe_correo_reenviar", { p_documento_id: documentoId, p_destinatario: destinatario?.trim() || null });
  if (error) return { ok: false, error: traducir(String(error.message)) };
  revalidatePath("/panel/facturacion");
  return { ok: true, data: { destinatario: (data as { destinatario: string }).destinatario } };
}
