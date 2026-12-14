import { requireSuperSU } from "@/lib/auth/require-supersu";
import { boldConfigurado } from "@/lib/pagos/bold/cliente";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { EncabezadoAdmin } from "../_componentes/encabezado-admin";
import { Caja, TituloCaja } from "../_componentes/ui-admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pagos de planes" };

const PROVEEDORES = ["BOLD", "MERCADOPAGO"] as const;
const AMBIENTES = ["PRUEBA", "PRODUCCION"] as const;
const ESTADOS = ["PENDIENTE", "APROBADO", "RECHAZADO", "REEMBOLSADO_PARCIAL", "REEMBOLSADO", "EN_DISPUTA"] as const;
const POR_PAGINA = 50;

interface Fila {
  pago_id: string;
  proveedor: string;
  negocio: string | null;
  plan: string | null;
  ciclo: string | null;
  monto: number;
  estado: string;
  ambiente: string | null;
  id_transaccion: string | null;
  enlace: string | null;
  estado_enlace: string | null;
  medio: string | null;
  creado_at: string;
}

const pesos = (v: unknown) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(v));
const elegir = <T extends string>(v: string | undefined, validos: readonly T[]): T | null => (v && (validos as readonly string[]).includes(v) ? (v as T) : null);

/**
 * Cobros de planes de TODOS los proveedores, con su ambiente (Prueba/Producción). Es el único lugar donde se ve
 * el ambiente: el checkout que ve la persona es el mismo en pruebas y en producción. Solo SuperSU (la RPC vuelve a exigirlo).
 */
export default async function AdminPagosPlataformaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireSuperSU();
  const q = await searchParams;
  const proveedor = elegir(q.proveedor, PROVEEDORES);
  const ambiente = elegir(q.ambiente, AMBIENTES);
  const estado = elegir(q.estado, ESTADOS);
  const pagina = Math.max(1, Math.floor(Number(q.pagina) || 1));

  const supabase = await createClient();
  const { data, error } = await (supabase as unknown as {
    rpc: (n: string, a: object) => Promise<{ data: { total: number; filas: Fila[] } | null; error: { message: string } | null }>;
  }).rpc("pagos_plataforma_admin_listar", {
    p_proveedor: proveedor,
    p_estado: estado,
    p_ambiente: ambiente,
    p_limite: POR_PAGINA,
    p_offset: (pagina - 1) * POR_PAGINA,
  });

  const enlace = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ proveedor, ambiente, estado, ...cambios })) if (v) p.set(k, v);
    const s = p.toString();
    return `/admin/pagos-plataforma${s ? `?${s}` : ""}`;
  };
  const chip = (activo: boolean) =>
    `inline-flex min-h-9 items-center border-2 px-3 font-mono text-[11px] font-bold uppercase ${activo ? "border-text bg-text text-bg" : "border-border text-text"}`;

  const filas = data?.filas ?? [];
  const total = data?.total ?? 0;

  return (
    <main className="w-full min-w-0 max-w-6xl flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-10">
      <EncabezadoAdmin
        seccion="Pagos"
        titulo="Cobros de planes por"
        resaltado="proveedor."
        descripcion={`Bold y Mercado Pago, en Prueba y Producción. ${boldConfigurado() ? "Bold tiene su llave configurada." : "Bold no tiene llave configurada: no se ofrece como medio de pago."} Los cobros de prueba no cuentan como ingreso real.`}
      />
      <Caja>
        <TituloCaja>Filtros</TituloCaja>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 font-mono text-[11px] uppercase text-text-muted">Proveedor</span>
            <Link href={enlace({ proveedor: null, pagina: null })} className={chip(!proveedor)}>Todos</Link>
            {PROVEEDORES.map((p) => <Link key={p} href={enlace({ proveedor: p, pagina: null })} className={chip(proveedor === p)}>{p === "BOLD" ? "Bold" : "Mercado Pago"}</Link>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 font-mono text-[11px] uppercase text-text-muted">Ambiente</span>
            <Link href={enlace({ ambiente: null, pagina: null })} className={chip(!ambiente)}>Todos</Link>
            {AMBIENTES.map((a) => <Link key={a} href={enlace({ ambiente: a, pagina: null })} className={chip(ambiente === a)}>{a === "PRUEBA" ? "Prueba" : "Producción"}</Link>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 font-mono text-[11px] uppercase text-text-muted">Estado</span>
            <Link href={enlace({ estado: null, pagina: null })} className={chip(!estado)}>Todos</Link>
            {ESTADOS.map((e) => <Link key={e} href={enlace({ estado: e, pagina: null })} className={chip(estado === e)}>{e.replaceAll("_", " ").toLowerCase()}</Link>)}
          </div>
        </div>
      </Caja>

      <Caja className="mt-4">
        <TituloCaja>{total} {total === 1 ? "cobro" : "cobros"}</TituloCaja>
        {error ? (
          <p className="p-4 text-[13px] text-danger">No se pudo leer el listado. Si la migración 228 aún no está aplicada, es lo esperado.</p>
        ) : filas.length === 0 ? (
          <p className="p-4 text-[13px] text-text-muted">No hay cobros con estos filtros.</p>
        ) : (
          <ul className="divide-y divide-border">
            {filas.map((f) => (
              <li key={f.pago_id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-[13px] text-text">
                <div className="min-w-0">
                  <p className="m-0 font-bold">{f.negocio ?? "—"} · {f.plan ?? "—"} {f.ciclo ? `(${f.ciclo.toLowerCase()})` : ""}</p>
                  <p className="m-0 font-mono text-[11px] text-text-muted">
                    {f.proveedor === "BOLD" ? "Bold" : "Mercado Pago"} · {new Date(f.creado_at).toLocaleString("es-CO", { timeZone: "America/Bogota" })}
                    {f.medio ? ` · ${f.medio}` : ""}{f.id_transaccion ? ` · tx ${f.id_transaccion.slice(0, 18)}` : ""}{f.enlace ? ` · ${f.enlace}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{pesos(f.monto)}</span>
                  <span className={`border-2 px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase ${f.ambiente === "PRODUCCION" ? "border-success text-success" : "border-border text-text-muted"}`}>
                    {f.ambiente === "PRODUCCION" ? "Producción" : f.ambiente === "PRUEBA" ? "Prueba" : "Sin definir"}
                  </span>
                  <span className="border-2 border-border px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase">{f.estado.replaceAll("_", " ")}</span>
                  {f.estado_enlace ? <span className="font-mono text-[10.5px] text-text-muted">enlace {f.estado_enlace.toLowerCase()}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2 p-4">
          {pagina > 1 ? <Link href={enlace({ pagina: String(pagina - 1) })} className={chip(false)}>← Anterior</Link> : null}
          {pagina * POR_PAGINA < total ? <Link href={enlace({ pagina: String(pagina + 1) })} className={chip(false)}>Siguiente →</Link> : null}
        </div>
      </Caja>
    </main>
  );
}
