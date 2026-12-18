import { consultarDirectorio, type FiltrosDirectorio } from "@/lib/crm/directorio";
import { resolverContexto } from "@/lib/auth/resolver-contexto";
import { generarExcel } from "@/lib/export/excel";
import { generarReportePdf } from "@/lib/export/pdf";
import { createClient } from "@/lib/supabase/server";
import { formatCOP } from "@/lib/utils";
import type { NextRequest } from "next/server";

/**
 * GET /api/crm/exportar — ADR-014, Fase D. "Exportar clientes" es exclusivo
 * de Barbería (03-Business-Rules/01_Roles.md) — `listarClientesCRM()` no
 * conoce ese permiso, solo aplica RLS por negocio, así que esta ruta lo
 * verifica explícitamente contra `resolverContexto().permisos.exportarClientes`
 * antes de generar nada. El `negocioId` sale del contexto resuelto server-side,
 * nunca de un parámetro del cliente — evita que alcance un negocio ajeno
 * simplemente cambiando el query string.
 */
// Neutraliza fórmulas de hoja de cálculo (=, +, -, @, tab, retorno) en celdas con texto escrito por clientes.
const FORMULA = ["=", "+", "-", "@", String.fromCharCode(9), String.fromCharCode(13)].join("");
const BOM = String.fromCharCode(0xfeff);
const CRLF = String.fromCharCode(13, 10);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const formato = searchParams.get("formato"); // "excel" | "pdf"
  if (formato !== "excel" && formato !== "pdf" && formato !== "csv") {
    return new Response("Parámetros inválidos", { status: 400 });
  }

  const contexto = await resolverContexto();
  if (!contexto.userId) return new Response("No autorizado", { status: 401 });
  if (!contexto.permisos.exportarClientes || !contexto.negocioId) {
    return new Response("No tienes permiso para exportar clientes.", { status: 403 });
  }

  // Mismos filtros que ve la persona en pantalla (el negocio sale del contexto, no del query string).
  const g = (k: string) => searchParams.get(k) || undefined;
  const filtros: FiltrosDirectorio = {
    q: g("q"),
    letra: g("letra"),
    etiqueta: g("etiqueta"),
    soloVip: searchParams.get("vip") === "1",
    ultimaVisita: g("ultima") as FiltrosDirectorio["ultimaVisita"],
    visitas: g("visitas") as FiltrosDirectorio["visitas"],
    contacto: g("contacto") as FiltrosDirectorio["contacto"],
    estado: g("estado") as FiltrosDirectorio["estado"],
    orden: g("orden") as FiltrosDirectorio["orden"],
    limite: 5000,
  };
  const supabase = await createClient();
  const [res, { data: negocio }] = await Promise.all([
    consultarDirectorio(supabase, filtros, contexto.negocioId, null),
    supabase.from("negocio").select("nombre").eq("id", contexto.negocioId).single(),
  ]);
  if (!res.ok) {
    console.error("[exportar] crm", res.error);
    return new Response("No se pudo generar la exportación.", { status: 403 });
  }

  const filas = res.items.map((c) => ({
    nombre: c.nombre,
    telefono: c.telefono ?? "",
    email: c.email ?? "",
    visitas: c.visitas,
    ltv: c.ltv,
    ultimaVisita: c.ultimaVisita ? c.ultimaVisita.slice(0, 10) : "",
    etiquetas: c.etiquetas.join(" | "),
  }));
  const nombreArchivo = `clientes-${contexto.negocioId.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}`;

  if (formato === "csv") {
    // Se neutralizan fórmulas (=,+,-,@) para que abrir el CSV en Excel no ejecute contenido ingresado por clientes.
    const celda = (v: string | number) => {
      const t = String(v);
      const seguro = t !== "" && FORMULA.includes(t[0]) ? "'" + t : t;
      return '"' + seguro.replaceAll('"', '""') + '"';
    };
    const lineas = [
      ["Nombre", "Teléfono", "Email", "Visitas", "LTV", "Última visita", "Etiquetas"].map(celda).join(","),
      ...filas.map((f) => [f.nombre, f.telefono, f.email, f.visitas, f.ltv, f.ultimaVisita, f.etiquetas].map(celda).join(",")),
    ];
    return new Response(BOM + lineas.join(CRLF), {
      headers: {
        "Cache-Control": "private, no-store, max-age=0, must-revalidate",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nombreArchivo}.csv"`,
      },
    });
  }

  if (formato === "excel") {
    const buffer = await generarExcel(
      [
        {
          nombre: "Clientes",
          columnas: [
            { header: "Nombre", key: "nombre", width: 26 },
            { header: "Teléfono", key: "telefono", width: 16 },
            { header: "Email", key: "email", width: 28 },
            { header: "Visitas", key: "visitas", width: 10 },
            { header: "LTV", key: "ltv", width: 14, formato: "moneda" },
            { header: "Última visita", key: "ultimaVisita", width: 14 },
            { header: "Etiquetas", key: "etiquetas", width: 24 },
          ],
          filas,
        },
      ],
      `Clientes — ${negocio?.nombre ?? "StylerNow"}`
    );
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Cache-Control": "private, no-store, max-age=0, must-revalidate",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nombreArchivo}.xlsx"`,
      },
    });
  }

  const pdfBytes = await generarReportePdf({
    titulo: "Clientes",
    negocioNombre: negocio?.nombre ?? "StylerNow",
    filtros: [`${filas.length} clientes${res.total > filas.length ? ` de ${res.total}` : ""}`],
    columnas: [
      { header: "Nombre", key: "nombre", width: 150 },
      { header: "Teléfono", key: "telefono", width: 85 },
      { header: "Visitas", key: "visitas", width: 55, alineacion: "derecha" },
      { header: "LTV", key: "ltvFormato", width: 90, alineacion: "derecha" },
      { header: "Última visita", key: "ultimaVisita", width: 80 },
    ],
    filas: filas.map((f) => ({ ...f, ltvFormato: formatCOP(f.ltv) })),
  });
  return new Response(new Uint8Array(pdfBytes), {
    headers: {
        "Cache-Control": "private, no-store, max-age=0, must-revalidate",
              "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nombreArchivo}.pdf"`,
    },
  });
}
