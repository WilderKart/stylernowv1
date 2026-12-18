import { requireSuperSU } from "@/lib/auth/require-supersu";
import { createClient } from "@/lib/supabase/server";
import { EncabezadoAdmin } from "../_componentes/encabezado-admin";
import { Caja, TituloCaja } from "../_componentes/ui-admin";
import { conciliarConsumoKiai, gestionarAlertaKiai, guardarConfigAlertasKiai } from "./actions";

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = await createClient() as any;
  const [{ data: alertasR }, { data: cfg }] = await Promise.all([
    db.from("fe_alerta").select("id,tipo,severidad,titulo,estado,ocurrencias,ultima_vez,negocio_id").neq("estado", "RESUELTA").order("ultima_vez", { ascending: false }).limit(100),
    db.from("fe_config").select("alerta_correos,alerta_pendiente_horas,alerta_cercania_pct").maybeSingle(),
  ]);
  const peso: Record<string, number> = { CRITICA: 0, AVISO: 1, INFO: 2 };
  const alertas = ((alertasR ?? []) as Array<Record<string, unknown>>).sort((a, b) => (peso[String(a.severidad)] ?? 3) - (peso[String(b.severidad)] ?? 3));
  const negocios = (c?.por_negocio ?? []) as Array<Record<string, unknown>>;
  return (
    <>
      <EncabezadoAdmin seccion="Ingresos y producto" titulo="KIAI: consumo y costos" descripcion="Solo cuentan las facturas aceptadas por la DIAN. Los comprobantes internos y los rechazos no se cuentan. El costo por barbería es analítica interna." />
      <form className="mb-4 flex gap-2 text-[13px]"><input name="anio" defaultValue={anio} className="h-9 w-24 rounded border border-border px-2" /><input name="mes" defaultValue={mes} className="h-9 w-16 rounded border border-border px-2" /><button className="rounded bg-primary px-3 text-white">Ver</button></form>
      <Caja className="mb-4"><TituloCaja>Alertas de facturación ({alertas.length} abiertas)</TituloCaja>
        {alertas.length === 0 ? <p className="text-[12.5px] text-text-faint">Sin alertas abiertas.</p> : (
          <ul className="divide-y divide-border text-[12.5px]">
            {alertas.map((a) => (
              <li key={String(a.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><strong className={a.severidad === "CRITICA" ? "text-danger" : ""}>{String(a.severidad)}</strong> · {String(a.titulo)} <span className="text-text-faint">· {String(a.ocurrencias)} vez/veces · {new Date(String(a.ultima_vez)).toLocaleString("es-CO")} · {String(a.estado).toLowerCase()}</span></span>
                <form action={gestionarAlertaKiai} className="flex gap-2"><input type="hidden" name="id" value={String(a.id)} />
                  {a.estado === "ABIERTA" ? <button name="accion" value="reconocer" className="rounded border border-border px-2 py-1">Reconocer</button> : null}
                  <button name="accion" value="resolver" className="rounded border border-border px-2 py-1">Resolver</button></form>
              </li>
            ))}
          </ul>
        )}
        <form action={guardarConfigAlertasKiai} className="mt-3 grid gap-2 text-[12.5px] sm:grid-cols-3">
          <label className="sm:col-span-3">Correos que reciben las alertas (máx. 10, separados por coma)<input name="correos" defaultValue={((cfg?.alerta_correos ?? []) as string[]).join(", ")} className="mt-1 h-9 w-full rounded border border-border px-2" /></label>
          <label>Horas para avisar de un documento detenido<input name="horas" type="number" min={1} max={168} defaultValue={cfg?.alerta_pendiente_horas ?? 6} className="mt-1 h-9 w-full rounded border border-border px-2" /></label>
          <label>% de cercanía al cambio de tarifa<input name="pct" type="number" min={1} max={100} step="1" defaultValue={cfg?.alerta_cercania_pct ?? 90} className="mt-1 h-9 w-full rounded border border-border px-2" /></label>
          <button className="self-end rounded bg-primary px-3 py-2 text-white">Guardar configuración</button>
        </form>
      </Caja>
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
