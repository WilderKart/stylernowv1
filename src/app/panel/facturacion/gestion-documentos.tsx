"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatCOP } from "@/lib/utils";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { confirmarEmision, prepararFactura, type CompradorFactura } from "./actions";
import { buscarDocumentos, detalleDocumento, reenviarFactura, type DetalleDocumento, type FilaDocumento, type Filtros } from "./gestion-actions";

const caja = "h-9 w-full rounded-lg border border-border bg-bg px-2 text-[12.5px] text-text";
const ESTADOS: Record<string, string> = { BORRADOR: "Por revisar", EN_COLA: "En cola", ENVIANDO: "Enviando", EN_VALIDACION: "En validación DIAN", ACEPTADA: "Aceptada", RECHAZADA: "Rechazada", ERROR_TECNICO: "Error técnico", GENERADO: "Comprobante interno", PREPARADA: "Preparada (no enviada)" };
const TIPOS: Record<string, string> = { FACTURA: "Factura", NOTA_CREDITO: "Nota crédito", COMPROBANTE_INTERNO: "Comprobante interno" };
const CORREO: Record<string, string> = { PENDIENTE: "Correo pendiente", ENVIADO: "Correo enviado", FALLIDO: "Correo fallido" };
const TIPOS_DOC = ["CC", "CE", "NIT", "PASAPORTE", "TI", "DOC_EXTRANJERO"];
const numeroDe = (d: FilaDocumento) => (d.prefijo ? `${d.prefijo}${d.consecutivo ?? ""}` : d.numero_interno ? `INT-${d.numero_interno}` : "Sin número");

function Revision({ doc, onListo }: { doc: FilaDocumento; onListo: () => void }) {
  const [c, setC] = useState<CompradorFactura>({ tipo_documento: "CC", numero: "", razon_social: "", email: "", ...(doc.comprador as Partial<CompradorFactura>) });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = (k: keyof CompradorFactura, etiqueta: string) => (
    <label className="block text-[12px] font-semibold text-text-muted">{etiqueta}
      <input value={String(c[k] ?? "")} onChange={(e) => setC({ ...c, [k]: e.target.value })} className={`${caja} mt-1 font-normal`} />
    </label>
  );
  async function confirmar() {
    setOcupado(true);
    setError(null);
    // Se guardan las correcciones sobre el MISMO borrador (no crea otra factura) y solo entonces se confirma el envío.
    const p = await prepararFactura(doc.reserva_id, c, false);
    if (!p.ok) { setOcupado(false); return setError(p.error); }
    const r = await confirmarEmision(p.data.id);
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    toast.success("Factura confirmada. Se envía a la DIAN a través de KIAI.");
    onListo();
  }
  return (
    <div className="mt-2 rounded-lg border border-border p-3">
      <p className="text-[12.5px] font-bold text-text">Revisa antes de enviar</p>
      <p className="mt-1 text-[12px] text-text-muted">Total {formatCOP(Number(doc.totales.total ?? 0))} (base {formatCOP(Number(doc.totales.base ?? 0))} + IVA {formatCOP(Number(doc.totales.iva ?? 0))}). Una vez aceptada por la DIAN no se puede modificar.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="block text-[12px] font-semibold text-text-muted">Tipo de documento
          <select value={c.tipo_documento} onChange={(e) => setC({ ...c, tipo_documento: e.target.value })} className={`${caja} mt-1 font-normal`}>{TIPOS_DOC.map((t) => <option key={t}>{t}</option>)}</select>
        </label>
        {campo("numero", "Número")}{c.tipo_documento === "NIT" ? campo("dv", "Dígito de verificación") : null}{campo("razon_social", "Nombre o razón social")}{campo("email", "Correo")}{campo("direccion", "Dirección")}{campo("ciudad", "Ciudad")}
      </div>
      {error ? <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p> : null}
      <Button className="mt-3" size="sm" loading={ocupado} onClick={confirmar}>Confirmar y enviar a la DIAN</Button>
    </div>
  );
}

function Detalle({ doc, puedeGestionar, onCambio }: { doc: FilaDocumento; puedeGestionar: boolean; onCambio: () => void }) {
  const [d, setD] = useState<DetalleDocumento | null>(null);
  const [dest, setDest] = useState(doc.comprador?.email ?? "");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    let vigente = true;
    void detalleDocumento(doc.id).then((r) => { if (vigente && r.ok) setD(r.data); });
    return () => { vigente = false; };
  }, [doc.id]);
  async function reenviar() {
    setOcupado(true);
    const r = await reenviarFactura(doc.id, dest);
    setOcupado(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(`Reenvío programado a ${r.data.destinatario}. No se crea otra factura.`);
    onCambio();
  }
  const aceptada = doc.estado === "ACEPTADA" && doc.tipo === "FACTURA";
  const asunto = encodeURIComponent(`Factura electrónica ${numeroDe(doc)}`);
  const cuerpo = encodeURIComponent(`Hola ${doc.comprador?.razon_social ?? ""}, te comparto tu factura ${numeroDe(doc)}. CUFE: ${doc.cufe ?? ""}`);
  return (
    <div className="mt-2 rounded-lg bg-surface p-3 text-[12px] text-text-muted">
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        <div><dt className="inline font-semibold">Cliente: </dt><dd className="inline">{doc.comprador?.razon_social ?? "—"} {doc.comprador?.numero ? `(${doc.comprador.tipo_documento ?? ""} ${doc.comprador.numero})` : ""}</dd></div>
        <div><dt className="inline font-semibold">Correo: </dt><dd className="inline">{doc.comprador?.email ?? "—"}</dd></div>
        <div><dt className="inline font-semibold">Fecha: </dt><dd className="inline">{new Date(doc.created_at).toLocaleString("es-CO")}</dd></div>
        <div><dt className="inline font-semibold">Estado DIAN: </dt><dd className="inline">{ESTADOS[doc.estado] ?? doc.estado}{doc.aceptada_at ? ` · ${new Date(doc.aceptada_at).toLocaleString("es-CO")}` : ""}</dd></div>
        <div><dt className="inline font-semibold">Valores: </dt><dd className="inline">base {formatCOP(Number(doc.totales.base ?? 0))} · IVA {formatCOP(Number(doc.totales.iva ?? 0))} · total {formatCOP(Number(doc.totales.total ?? 0))}</dd></div>
        <div><dt className="inline font-semibold">Pagado con: </dt><dd className="inline">{doc.medios_pago.map((m) => `${m.medio.replaceAll("_", " ").toLowerCase()} ${formatCOP(Number(m.monto))}`).join(", ") || "—"}</dd></div>
        {doc.cufe ? <div className="sm:col-span-2"><dt className="inline font-semibold">CUFE: </dt><dd className="inline break-all font-mono">{doc.cufe}</dd></div> : null}
        {doc.motivo_rechazo ? <div className="sm:col-span-2 text-danger"><dt className="inline font-semibold">Motivo: </dt><dd className="inline">{doc.motivo_rechazo}</dd></div> : null}
      </dl>
      {aceptada ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Link className="font-semibold text-primary" href={`/api/fe/documento/${doc.id}/pdf`}>PDF / representación</Link>
          <Link className="font-semibold text-primary" href={`/api/fe/documento/${doc.id}/xml`}>XML</Link>
          {doc.comprador?.email ? <a className="font-semibold text-primary" href={`mailto:${doc.comprador.email}?subject=${asunto}&body=${cuerpo}`}>Escribir desde mi correo</a> : null}
        </div>
      ) : null}
      {aceptada && puedeGestionar ? (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="block text-[12px] font-semibold">Reenviar a
            <input value={dest} onChange={(e) => setDest(e.target.value)} type="email" className={`${caja} mt-1 w-64 font-normal`} />
          </label>
          <Button size="sm" variant="secondary" loading={ocupado} onClick={reenviar}>Reenviar factura</Button>
        </div>
      ) : null}
      {d ? (
        <>
          {d.correos.length > 0 ? (
            <div className="mt-3"><p className="font-semibold text-text">Correos</p>
              <ul className="mt-1">{d.correos.map((c) => <li key={c.id}>{CORREO[c.estado] ?? c.estado} · {c.tipo === "REENVIO" ? "reenvío" : "automático"} · {c.destinatario} · {new Date(c.enviado_at ?? c.created_at).toLocaleString("es-CO")}{c.ultimo_error ? ` · ${c.ultimo_error}` : ""}</li>)}</ul>
            </div>
          ) : null}
          <div className="mt-3"><p className="font-semibold text-text">Historial de procesamiento</p>
            <ol className="mt-1 list-decimal pl-4">{d.eventos.map((e, i) => <li key={i}>{new Date(e.created_at).toLocaleString("es-CO")} · {e.evento.replaceAll("_", " ").toLowerCase()}{e.estado_resultante ? ` → ${ESTADOS[e.estado_resultante] ?? e.estado_resultante}` : ""}</li>)}</ol>
          </div>
        </>
      ) : <p className="mt-2">Cargando historial…</p>}
    </div>
  );
}

export function GestionDocumentos({ negocioId, esDueno, sedes, profesionales }: { negocioId: string; esDueno: boolean; sedes: Array<{ id: string; nombre: string }>; profesionales: Array<{ id: string; nombre: string }> }) {
  const [f, setF] = useState<Filtros>({});
  const [aplicados, setAplicados] = useState<Filtros>({});
  const [pagina, setPagina] = useState(1);
  const [orden, setOrden] = useState<"fecha" | "total" | "estado">("fecha");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [datos, setDatos] = useState<{ total: number; tam: number; filas: FilaDocumento[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const cargar = useCallback(async () => {
    const r = await buscarDocumentos(negocioId, aplicados, pagina, orden, dir);
    if (r.ok) { setDatos(r.data); setError(null); } else setError(r.error);
  }, [negocioId, aplicados, pagina, orden, dir]);
  useEffect(() => { const t = setTimeout(() => void cargar(), 0); return () => clearTimeout(t); }, [cargar, version]);

  const set = (k: keyof Filtros, v: string) => setF((p) => ({ ...p, [k]: v }));
  const aplicar = () => { setPagina(1); setAplicados(f); };
  const limpiar = () => { setF({}); setAplicados({}); setPagina(1); };
  const qs = new URLSearchParams({ negocio: negocioId, ...Object.fromEntries(Object.entries(aplicados).filter(([, v]) => v)) }).toString();
  const paginas = datos ? Math.max(1, Math.ceil(datos.total / datos.tam)) : 1;
  const porRevisar = datos?.filas.filter((d) => d.estado === "BORRADOR") ?? [];

  return (
    <div className="flex flex-col gap-4">
      {porRevisar.length > 0 ? (
        <Card>
          <p className="text-[13px] font-bold text-text">Por revisar ({porRevisar.length})</p>
          <p className="mt-1 text-[12.5px] text-text-muted">StylerNow preparó estas facturas con los datos guardados del cliente. Revísalas y confírmalas: nada se envía a la DIAN sin tu confirmación.</p>
          <ul className="mt-2 flex flex-col divide-y divide-border">
            {porRevisar.map((d) => (
              <li key={d.id} className="py-2 text-[12.5px]">
                <div className="flex items-center justify-between gap-2"><span className="text-text">{d.comprador?.razon_social ?? "Cliente"} · {formatCOP(Number(d.totales.total ?? 0))} {d.origen === "AUTOMATICA" ? <span className="text-text-faint">· preparada automáticamente</span> : null}</span>
                  {esDueno ? <Button size="sm" variant="secondary" onClick={() => setAbierto(abierto === `r${d.id}` ? null : `r${d.id}`)}>Revisar</Button> : null}</div>
                {abierto === `r${d.id}` ? <Revision doc={d} onListo={() => { setAbierto(null); setVersion((v) => v + 1); }} /> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <p className="text-[13px] font-bold text-text">Documentos</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="text-[11.5px] font-semibold text-text-muted">Desde<input type="date" value={f.desde ?? ""} onChange={(e) => set("desde", e.target.value)} className={`${caja} mt-1 font-normal`} /></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Hasta<input type="date" value={f.hasta ?? ""} onChange={(e) => set("hasta", e.target.value)} className={`${caja} mt-1 font-normal`} /></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Estado<select value={f.estado ?? ""} onChange={(e) => set("estado", e.target.value)} className={`${caja} mt-1 font-normal`}><option value="">Todos</option>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Tipo<select value={f.tipo ?? ""} onChange={(e) => set("tipo", e.target.value)} className={`${caja} mt-1 font-normal`}><option value="">Todos</option>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Número<input value={f.numero ?? ""} onChange={(e) => set("numero", e.target.value)} className={`${caja} mt-1 font-normal`} /></label>
          <label className="text-[11.5px] font-semibold text-text-muted">CUFE<input value={f.cufe ?? ""} onChange={(e) => set("cufe", e.target.value)} className={`${caja} mt-1 font-normal`} /></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Cliente (nombre o identificación)<input value={f.cliente ?? ""} onChange={(e) => set("cliente", e.target.value)} className={`${caja} mt-1 font-normal`} /></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Sede<select value={f.sede_id ?? ""} onChange={(e) => set("sede_id", e.target.value)} className={`${caja} mt-1 font-normal`}><option value="">Todas</option>{sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Profesional<select value={f.profesional_id ?? ""} onChange={(e) => set("profesional_id", e.target.value)} className={`${caja} mt-1 font-normal`}><option value="">Todos</option>{profesionales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Medio de pago<select value={f.medio_pago ?? ""} onChange={(e) => set("medio_pago", e.target.value)} className={`${caja} mt-1 font-normal`}><option value="">Todos</option><option value="EFECTIVO">Efectivo</option><option value="DATAFONO_PROPIO">Datáfono propio</option><option value="ANTICIPO_PAGO_DIRECTO">Anticipo (pago directo)</option><option value="MERCADOPAGO">Mercado Pago</option></select></label>
          <label className="text-[11.5px] font-semibold text-text-muted">Ordenar por<select value={`${orden}:${dir}`} onChange={(e) => { const [o, d] = e.target.value.split(":"); setOrden(o as typeof orden); setDir(d as typeof dir); setPagina(1); }} className={`${caja} mt-1 font-normal`}><option value="fecha:desc">Fecha (reciente)</option><option value="fecha:asc">Fecha (antigua)</option><option value="total:desc">Valor (mayor)</option><option value="total:asc">Valor (menor)</option><option value="estado:asc">Estado</option></select></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={aplicar}>Aplicar filtros</Button>
          <Button size="sm" variant="secondary" onClick={limpiar}>Limpiar</Button>
          <a className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-[12.5px] font-semibold text-text" href={`/api/fe/documentos/exportar?${qs}`}>Exportar CSV</a>
        </div>
        {error ? <p role="alert" className="mt-3 text-[12.5px] text-danger">{error}</p> : null}
        {datos && datos.filas.length === 0 ? <p className="mt-3 text-[12.5px] text-text-faint">No hay documentos con esos filtros.</p> : null}
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {datos?.filas.map((d) => (
            <li key={d.id} className="py-2 text-[12.5px]">
              <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 text-left" aria-expanded={abierto === d.id} onClick={() => setAbierto(abierto === d.id ? null : d.id)}>
                <span className="text-text">{TIPOS[d.tipo] ?? d.tipo} {numeroDe(d)}{d.comprador?.razon_social ? ` · ${d.comprador.razon_social}` : ""} · {formatCOP(Number(d.totales.total ?? 0))}</span>
                <span className="flex items-center gap-2">
                  {d.correo ? <span className="text-[11px] text-text-faint">{CORREO[d.correo.estado] ?? d.correo.estado}</span> : null}
                  <strong className={d.estado === "RECHAZADA" || d.estado === "ERROR_TECNICO" ? "text-danger" : "text-text"}>{ESTADOS[d.estado] ?? d.estado}</strong>
                </span>
              </button>
              {abierto === d.id ? (
                <>
                  {d.tipo === "COMPROBANTE_INTERNO" ? <Link className="mt-1 inline-block font-semibold text-primary" href={`/panel/facturacion/interno/${d.id}`}>Ver / imprimir comprobante interno</Link> : <Detalle doc={d} puedeGestionar={esDueno} onCambio={() => setVersion((v) => v + 1)} />}
                </>
              ) : null}
            </li>
          ))}
        </ul>
        {datos && datos.total > datos.tam ? (
          <div className="mt-3 flex items-center justify-between text-[12.5px] text-text-muted">
            <span>{datos.total} documentos · página {pagina} de {paginas}</span>
            <span className="flex gap-2"><Button size="sm" variant="secondary" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</Button><Button size="sm" variant="secondary" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente</Button></span>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
