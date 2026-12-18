import { createClient } from "@/lib/supabase/server";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const CAMPOS = ["desde", "hasta", "estado", "tipo", "numero", "cufe", "cliente", "sede_id", "profesional_id", "medio_pago"] as const;
/** Neutraliza fórmulas de hoja de cálculo (=, +, -, @) y comillas: el CSV lo abre una persona en Excel. */
const celda = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** GET /api/fe/documentos/exportar?negocio=…&estado=… — CSV de los documentos que cumplen los mismos filtros del historial (máx. 5.000). El aislamiento lo impone la base. */
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("no autenticado", { status: 401 });
  const p = req.nextUrl.searchParams;
  const negocio = p.get("negocio") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(negocio)) return new Response("negocio inválido", { status: 400 });
  const filtros: Record<string, string> = {};
  for (const c of CAMPOS) { const v = p.get(c)?.trim(); if (v) filtros[c] = v.slice(0, 80); }
  const filas: string[] = [["Fecha", "Tipo", "Número", "Estado", "Cliente", "Identificación", "Total", "CUFE", "Correo"].map(celda).join(",")];
  for (let pagina = 1; pagina <= 10; pagina++) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("fe_documentos_buscar", { p_negocio_id: negocio, p_filtros: filtros, p_pagina: pagina, p_tam: 500, p_orden: "fecha", p_dir: "desc" });
    if (error) return new Response("sin permiso o filtros inválidos", { status: 403 });
    const lote = (data?.filas ?? []) as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const d of lote) {
      filas.push([new Date(d.created_at).toISOString(), d.tipo, d.prefijo ? `${d.prefijo}${d.consecutivo}` : d.numero_interno ?? "", d.estado, d.comprador?.razon_social ?? "", d.comprador?.numero ?? "", d.totales?.total ?? "", d.cufe ?? "", d.correo?.estado ?? ""].map(celda).join(","));
    }
    if (lote.length < 500) break;
  }
  return new Response("﻿" + filas.join("\r\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="documentos-fiscales.csv"', "Cache-Control": "private, no-store" } });
}
