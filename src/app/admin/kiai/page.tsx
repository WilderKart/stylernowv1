import { requireSuperSU } from "@/lib/auth/require-supersu";
import { createClient } from "@/lib/supabase/server";
import { EncabezadoAdmin } from "../_componentes/encabezado-admin";
import { Caja, TituloCaja } from "../_componentes/ui-admin";
import { conciliarConsumoKiai } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "KIAI: consumo y costos" };

const pesos = (v: unknown) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(v ?? 0));

export default async function KiaiAdminPage({ searchParams }: { searchParams: Promise<{ anio?: string; mes?: string }> }) {
  await requireSuperSU();
  const sp = await searchParams;
  const ahora = new Date();
  const anio = Number(sp.anio) || ahora.getFullYear(), mes = Number(sp.mes) || ahora.getMonth() + 1;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: c, error } = await (await createClient() as any).rpc("fe_consumo_mensual", { p_anio: anio, p_mes: mes });
  const negocios = (c?.por_negocio ?? []) as Array<Record<string, unknown>>;
  return (
    <>
      <EncabezadoAdmin seccion="Ingresos y producto" titulo="KIAI: consumo y costos" descripcion="Solo cuentan las facturas aceptadas por la DIAN. Los comprobantes internos y los rechazos no se cuentan. El costo por barbería es analítica interna." />
      <form className="mb-4 flex gap-2 text-[13px]"><input name="anio" defaultValue={anio} className="h-9 w-24 rounded border border-border px-2" /><input name="mes" defaultValue={mes} className="h-9 w-16 rounded border border-border px-2" /><button className="rounded bg-primary px-3 text-white">Ver</button></form>
      {error || !c ? <p className="text-danger">No se pudo calcular el consumo.</p> : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            {[["Facturas aceptadas", c.documentos_cobrables], ["Tarifa aplicable (por documento)", pesos(c.tarifa_unitaria)], ["Costo estimado KIAI", pesos(c.costo_estimado)], ["Ingreso por adicionales", pesos(c.ingreso_adicional)]].map(([t, v]) => (
              <Caja key={String(t)}><TituloCaja>{String(t)}</TituloCaja><p className="text-[20px] font-bold">{String(v)}</p></Caja>
            ))}
          </div>
          <Caja><TituloCaja>Margen bruto aproximado</TituloCaja><p className="text-[20px] font-bold">{pesos(c.margen_bruto_aprox)}</p><p className="text-[12px] text-text-faint">La integración única de {pesos(c.integracion_unica)} se registra aparte. {c.regla_rango}</p></Caja>
          {(c.alertas ?? []).map((a: string) => <p key={a} className="mt-3 rounded bg-warning/10 p-2 text-[12.5px]">{a} (aviso: no se suspende ningún servicio automáticamente)</p>)}
          <Caja className="mt-4"><TituloCaja>Por barbería</TituloCaja>
            <table className="w-full text-[12.5px]"><thead><tr className="text-left text-text-faint"><th>Negocio</th><th>Aceptadas</th><th>Rechazadas</th><th>Pendientes</th><th>Costo estimado</th></tr></thead>
              <tbody>{negocios.map((n, i) => <tr key={i}><td>{String(n.negocio ?? n.negocio_id)}</td><td>{String(n.aceptadas ?? 0)}</td><td>{String(n.rechazadas ?? 0)}</td><td>{String(n.pendientes ?? 0)}</td><td>{pesos(n.costo_estimado)}</td></tr>)}</tbody></table>
          </Caja>
          <Caja className="mt-4"><TituloCaja>Conciliación con la factura de KIAI</TituloCaja>
            {c.conciliacion ? <p className="text-[12.5px]">Registrado: {c.conciliacion.documentos_kiai} documentos · {pesos(c.conciliacion.valor_facturado)} (estimado: {c.documentos_cobrables} documentos · {pesos(c.costo_estimado)}).</p> : <p className="text-[12.5px] text-text-faint">Sin conciliar este mes.</p>}
            <form action={conciliarConsumoKiai} className="mt-2 flex flex-wrap gap-2 text-[12.5px]"><input type="hidden" name="anio" value={anio} /><input type="hidden" name="mes" value={mes} />
              <input name="documentos" placeholder="Documentos según KIAI" className="h-9 rounded border border-border px-2" /><input name="valor" placeholder="Valor facturado" className="h-9 rounded border border-border px-2" /><input name="notas" placeholder="Notas" className="h-9 rounded border border-border px-2" /><button className="rounded bg-primary px-3 text-white">Guardar</button></form>
          </Caja>
        </>
      )}
    </>
  );
}
