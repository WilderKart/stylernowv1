import { requireSuperSU } from "@/lib/auth/require-supersu";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EncabezadoAdmin } from "../../_componentes/encabezado-admin";
import { Caja, TituloCaja } from "../../_componentes/ui-admin";
import { Descargas, FormularioFiscal } from "../controles";
import { tabla } from "../datos";

export const dynamic = "force-dynamic";

const s = (v: unknown) => (v == null || v === "" ? "—" : String(v));
const fecha = (v: unknown) => (v ? new Date(String(v)).toLocaleString("es-CO", { timeZone: "America/Bogota" }) : "—");

export default async function DocumentoFiscalPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSuperSU();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [doc, eventos] = await Promise.all([
    tabla("documento_fiscal").select("*, negocio:negocio_id(nombre)").eq("id", id),
    tabla("documento_fiscal_evento").select("*").eq("documento_id", id).order("id", { ascending: true }),
  ]);
  const d = doc.data?.[0];
  if (!d) notFound();
  const disponibles = (["pdf", "xml", "adjunto"] as const).filter((c) => d[`${c}_ruta`]);
  const filas: [string, string][] = [
    ["Negocio", s((d.negocio as { nombre?: string } | null)?.nombre)], ["Estado DIAN", `${s(d.estado)}${d.motivo_estado ? ` · ${String(d.motivo_estado)}` : ""}`],
    ["Número", d.numero ? `${d.prefijo ?? ""}${String(d.numero)}` : "—"], ["CUFE / CUDE", s(d.cufe)], ["Concepto", s(d.concepto)], ["Total", s(d.total)],
    ["Entorno / proveedor", `${s(d.entorno)} / ${s(d.proveedor)}`], ["Pago", s(d.pago_id)], ["Factura origen", s(d.factura_origen_id)],
    ["Intentos", s(d.intentos)], ["Transmitido", fecha(d.transmitido_at)], ["Validada", fecha(d.validada_at)],
    ["XML", d.xml_sha256 ? `${fecha(d.xml_at)} · ${String(d.xml_sha256)}` : "pendiente"], ["PDF", d.pdf_sha256 ? `${fecha(d.pdf_at)} · ${String(d.pdf_sha256)}` : "pendiente"],
    ["AttachedDocument", d.adjunto_sha256 ? `${fecha(d.adjunto_at)} · ${String(d.adjunto_sha256)}` : "pendiente"],
    ["Correo", `${s(d.correo_estado)} · ${fecha(d.correo_at)}${d.correo_error ? ` · ${String(d.correo_error)}` : ""}`],
  ];
  return (
    <main className="w-full min-w-0 max-w-5xl flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-10 lg:max-w-6xl 2xl:max-w-[1400px]">
      <EncabezadoAdmin seccion="Facturación" titulo={d.tipo === "FACTURA" ? "Factura" : "Nota crédito"} acciones={<Link href="/admin/facturacion" className="inline-flex min-h-11 items-center border-2 border-border px-3.5 font-mono text-[11.5px] font-bold uppercase text-text">Volver</Link>} />
      <Caja destacada>
        <TituloCaja>Ciclo del documento</TituloCaja>
        <dl className="grid gap-x-4 gap-y-1 p-4 text-[12.5px] text-text sm:grid-cols-[180px_1fr] sm:p-5">
          {filas.map(([k, v]) => (<div key={k} className="contents"><dt className="font-bold">{k}</dt><dd className="break-all">{v}</dd></div>))}
        </dl>
        <div className="px-4 pb-4 sm:px-5"><Descargas id={id} disponibles={[...disponibles]} /></div>
      </Caja>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {["RECHAZADA", "REVISION_MANUAL", "ERROR_NO_RECUPERABLE", "PENDIENTE_DATOS", "PENDIENTE_CONFIG"].includes(String(d.estado)) ? (
          <Caja><TituloCaja>Reintento controlado</TituloCaja><div className="p-4"><FormularioFiscal accion="reintentar" id={id} boton="Reintentar" confirmar="Si ya se había transmitido, primero se consultará al proveedor. ¿Continuar?" /></div></Caja>
        ) : null}
        {d.numero && ["RECHAZADA", "REVISION_MANUAL", "PENDIENTE_CONFIG"].includes(String(d.estado)) && (d.sin_documento || !d.transmitido_at) ? (
          <Caja><TituloCaja>Resolución vencida o reemplazada</TituloCaja><div className="p-4"><FormularioFiscal accion="liberar" id={id} boton="Liberar número" confirmar="El número actual queda anulado en el historial y se asignará otro de la resolución activa. Confirma antes con el contador. ¿Continuar?" /></div></Caja>
        ) : null}
        {d.estado === "REVISION_MANUAL" && d.proveedor === "yabi" && d.transmitido_at && d.emision ? (
          <Caja><TituloCaja>Vincular documento verificado</TituloCaja><div className="p-4"><FormularioFiscal accion="vincular" id={id} boton="Vincular y consultar" confirmar="Solo si comprobaste en el portal que el documento tiene el mismo adquirente, total, fecha y número. ¿Continuar?"><input name="referencia" className="min-h-11 w-full border-2 border-border bg-bg px-3 text-[14px] text-text" placeholder="Identificador (uid) del documento en Yabi" required minLength={4} maxLength={200} /></FormularioFiscal></div></Caja>
        ) : null}
        {d.estado === "REVISION_MANUAL" && d.motivo_estado === "YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA" ? (
          <Caja><TituloCaja>El consecutivo es de otro documento</TituloCaja><div className="p-4"><FormularioFiscal accion="descartar" id={id} boton="Descartar consecutivo" confirmar="Solo si comprobaste en el portal que el documento con ese número NO es esta factura. Si lo fuera, se facturaría dos veces. ¿Continuar?"><input name="referencia" className="min-h-11 w-full border-2 border-border bg-bg px-3 text-[14px] text-text" placeholder="Identificador (uid) del documento ajeno" required minLength={4} maxLength={200} /></FormularioFiscal></div></Caja>
        ) : null}
        {d.estado === "VALIDADA" ? (
          <Caja><TituloCaja>Correo</TituloCaja><div className="p-4"><FormularioFiscal accion="reenviar" id={id} boton="Reenviar correo" motivo={false} confirmar="Se reenvía el mismo documento; no se vuelve a emitir. ¿Continuar?" /></div></Caja>
        ) : null}
      </div>
      <Caja className="mt-4">
        <TituloCaja>Historial</TituloCaja>
        <ol className="space-y-1 p-4 text-[12px] text-text sm:p-5">
          {(eventos.data ?? []).map((e) => (<li key={String(e.id)} className="break-all">{fecha(e.created_at)} · {s(e.tipo)} {e.estado_despues ? `${s(e.estado_antes)} → ${String(e.estado_despues)}` : ""} · {s(e.actor_tipo)} {e.detalle ? JSON.stringify(e.detalle) : ""}</li>))}
        </ol>
      </Caja>
    </main>
  );
}
