import { requireSuperSU } from "@/lib/auth/require-supersu";
import { listarDocumentos } from "../datos";

/** CSV de documentos propios y sus metadatos (para no depender del proveedor). Solo Super Admin. */
export async function GET(request: Request) {
  await requireSuperSU();
  const filtros = Object.fromEntries(new URL(request.url).searchParams);
  const r = await listarDocumentos(filtros, 5000);
  if (r.error) return new Response("no disponible", { status: 400 });
  const celda = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const columnas = ["created_at", "tipo", "entorno", "prefijo", "numero", "cufe", "estado", "concepto", "total", "proveedor", "correo_estado", "validada_at", "pago_id", "negocio_id", "id"];
  const filas = [columnas, ...(r.data ?? []).map((d) => columnas.map((c) => d[c]))];
  return new Response("﻿" + filas.map((f) => f.map(celda).join(";")).join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="stylernow-documentos-fiscales.csv"', "Cache-Control": "private, no-store" },
  });
}
