import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { datosDesdeDocumento, LEYENDA_COMPROBANTE_INTERNO, nombreMedio } from "@/lib/fe/interno";
import { createClient } from "@/lib/supabase/server";
import { formatCOP } from "@/lib/utils";
import { notFound } from "next/navigation";
import { BotonImprimir } from "./boton-imprimir";

export const metadata = { title: "Comprobante interno" };
export const dynamic = "force-dynamic";

export default async function ComprobanteInternoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/facturacion");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (await createClient()) as any;
  const { data: d } = await db.from("fe_documento").select("numero_interno,created_at,lineas,totales,propina,medios_pago,negocio_id").eq("id", id).eq("tipo", "COMPROBANTE_INTERNO").maybeSingle();
  if (!d) notFound(); // RLS: un id de otro negocio no existe para este usuario
  const [{ data: n }, { data: p }] = await Promise.all([db.from("negocio").select("nombre").eq("id", d.negocio_id).maybeSingle(), db.from("fe_perfil_tributario").select("nit,dv").eq("negocio_id", d.negocio_id).maybeSingle()]);
  const c = datosDesdeDocumento(d, n?.nombre ?? "Negocio", p?.nit ? `${p.nit}${p.dv ? "-" + p.dv : ""}` : null);
  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-md flex-1 px-5 py-8">
        <article className="rounded-2xl border border-border bg-white p-5 text-[12.5px] text-black print:border-0">
          <p className="text-[11px] font-bold">{LEYENDA_COMPROBANTE_INTERNO}</p>
          <h1 className="mt-3 text-[16px] font-bold">{c.negocio}</h1>
          {c.nit ? <p>NIT {c.nit}</p> : null}
          <p className="mt-1 font-semibold">Comprobante interno N.º {c.numero}</p>
          <p>{new Date(c.fecha).toLocaleString("es-CO", { timeZone: "America/Bogota" })}</p>
          <ul className="mt-3">{c.lineas.map((l, i) => <li key={i} className="flex justify-between"><span>{l.cantidad} × {l.descripcion}</span><span>{formatCOP(l.precio * l.cantidad)}</span></li>)}</ul>
          <p className="mt-3 flex justify-between text-[14px] font-bold"><span>Total</span><span>{formatCOP(c.total)}</span></p>
          {c.medios.map((m, i) => <p key={i} className="flex justify-between"><span>Pagado con {nombreMedio(m.medio)}</span><span>{formatCOP(m.monto)}</span></p>)}
          {c.propina > 0 ? <p className="flex justify-between"><span>Propina voluntaria (no incluida)</span><span>{formatCOP(c.propina)}</span></p> : null}
          <p className="mt-4 text-[11px] font-bold">{LEYENDA_COMPROBANTE_INTERNO}</p>
        </article>
        <div className="mt-4 flex gap-2 print:hidden"><BotonImprimir /><a className="text-[12.5px] font-semibold text-primary" href={`/api/fe/interno/${id}/pdf`}>Descargar PDF</a></div>
      </main>
    </div>
  );
}
