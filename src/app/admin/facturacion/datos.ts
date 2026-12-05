import "server-only";
import { adminFiscal } from "@/lib/facturacion/repositorio";

/** Lecturas de la consola. SOLO se importan desde páginas y rutas que ya pasaron requireSuperSU(). */
export type Fila = Record<string, unknown>;
export interface FiltrosFiscales {
  q?: string;
  estado?: string;
  entorno?: string;
  tipo?: string;
  desde?: string;
  hasta?: string;
}

type Consulta = {
  select: (c: string) => Consulta;
  eq: (c: string, v: unknown) => Consulta;
  gte: (c: string, v: string) => Consulta;
  lte: (c: string, v: string) => Consulta;
  or: (f: string) => Consulta;
  in: (c: string, v: string[]) => Consulta;
  order: (c: string, o: { ascending: boolean }) => Consulta;
  limit: (n: number) => Consulta;
} & PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>;

export const tabla = (nombre: string) => (adminFiscal() as unknown as { from: (t: string) => Consulta }).from(nombre);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const COLUMNAS =
  "id, tipo, entorno, negocio_id, pago_id, concepto, total, estado, motivo_estado, proveedor, prefijo, numero, cufe, correo_estado, intentos, created_at, validada_at, negocio:negocio_id(nombre)";

export async function listarDocumentos(f: FiltrosFiscales, limite = 100) {
  let c = tabla("documento_fiscal").select(COLUMNAS).order("created_at", { ascending: false }).limit(limite);
  if (f.estado && /^[A-Z_]+$/.test(f.estado)) c = c.eq("estado", f.estado);
  if (f.entorno === "SANDBOX" || f.entorno === "PRODUCCION") c = c.eq("entorno", f.entorno);
  if (f.tipo === "FACTURA" || f.tipo === "NOTA_CREDITO") c = c.eq("tipo", f.tipo);
  if (f.desde && FECHA.test(f.desde)) c = c.gte("created_at", `${f.desde}T00:00:00-05:00`);
  if (f.hasta && FECHA.test(f.hasta)) c = c.lte("created_at", `${f.hasta}T23:59:59-05:00`);
  // Búsqueda por número, CUFE, pago, documento o negocio (nombre o NIT). El texto se limpia: nunca se interpola sintaxis de filtro.
  const q = (f.q ?? "").replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 100);
  if (q) {
    if (UUID.test(q)) c = c.or(`id.eq.${q},pago_id.eq.${q},negocio_id.eq.${q}`);
    else {
      const [perfiles, negocios] = await Promise.all([
        tabla("perfil_fiscal_negocio").select("negocio_id").or(`numero.ilike.%${q}%,razon_social.ilike.%${q}%`).limit(30),
        tabla("negocio").select("id").or(`nombre.ilike.%${q}%`).limit(30),
      ]);
      const ids = [...(perfiles.data ?? []).map((p) => String(p.negocio_id)), ...(negocios.data ?? []).map((n) => String(n.id))].filter((x) => UUID.test(x));
      const filtros = [`cufe.ilike.%${q}%`];
      const numero = /(\d+)$/.exec(q)?.[1];
      if (numero && numero.length < 16) filtros.push(`numero.eq.${numero}`);
      if (ids.length) filtros.push(`negocio_id.in.(${ids.join(",")})`);
      c = c.or(filtros.join(","));
    }
  }
  return c;
}
