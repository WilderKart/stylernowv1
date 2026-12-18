"use client";

import { Button } from "@/components/ui/button";
import { formatCOP } from "@/lib/utils";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  confirmarEmision,
  generarComprobanteInterno,
  obtenerClienteParaFactura,
  obtenerOpcionesDocumento,
  prepararFactura,
  type CompradorFactura,
  type DocumentoFiscal,
  type OpcionesDocumento,
} from "../facturacion/actions";

/**
 * «¿Qué comprobante deseas generar?» — aparece UNA vez por venta cuando el negocio tiene facturación electrónica activa.
 * Puede cerrarse y retomarse desde Facturación → Ventas pendientes de comprobante. La decisión queda registrada en la base;
 * si la factura es obligatoria o la obligación no se ha determinado, el comprobante interno llega deshabilitado y el servidor lo rechaza igual.
 */
const VACIO: CompradorFactura = { tipo_documento: "CC", numero: "", razon_social: "", email: "" };
const TIPOS_DOC = ["CC", "CE", "NIT", "PASAPORTE", "TI", "DOC_EXTRANJERO"];
const caja = "h-10 w-full rounded-lg border border-border bg-bg px-2 text-[12.5px] text-text";

type Paso = "cargando" | "elegir" | "datos" | "resumen" | "hecho";

export function ComprobanteModal({ reservaId, total, onCerrar }: { reservaId: string; total: number; onCerrar: () => void }) {
  const [paso, setPaso] = useState<Paso>("cargando");
  const [opciones, setOpciones] = useState<OpcionesDocumento | null>(null);
  const [comprador, setComprador] = useState<CompradorFactura>(VACIO);
  const [origen, setOrigen] = useState<string>("");
  const [guardarCliente, setGuardarCliente] = useState(false);
  const [doc, setDoc] = useState<DocumentoFiscal | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cerrarRef = useRef(onCerrar);
  useEffect(() => { cerrarRef.current = onCerrar; });

  useEffect(() => {
    obtenerOpcionesDocumento(reservaId).then((r) => {
      if (!r.ok) { setError(r.error); setPaso("elegir"); return; }
      if (!r.data.modulo_activo) return cerrarRef.current(); // sin adicional: la caja funciona como siempre
      setOpciones(r.data);
      setPaso("elegir");
    });
  }, [reservaId]);

  async function elegirFactura() {
    setError(null);
    const r = await obtenerClienteParaFactura(reservaId);
    if (r.ok) { setOrigen(r.data.origen); if (r.data.comprador) setComprador({ ...VACIO, ...r.data.comprador }); }
    setPaso("datos");
  }
  async function elegirInterno() {
    setOcupado(true); setError(null);
    const r = await generarComprobanteInterno(reservaId);
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    setDoc(r.data); setPaso("hecho");
  }
  async function revisar() {
    setOcupado(true); setError(null);
    const r = await prepararFactura(reservaId, comprador, guardarCliente);
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    setDoc(r.data); setPaso("resumen");
  }
  async function emitir() {
    if (!doc) return;
    setOcupado(true); setError(null);
    const r = await confirmarEmision(doc.id); // idempotente: un segundo clic devuelve el mismo documento y el mismo consecutivo
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    setDoc(r.data); setPaso("hecho");
  }
  const campo = (k: keyof CompradorFactura, etiqueta: string, tipo = "text") => (
    <label className="block text-[12px] font-semibold text-text-muted">{etiqueta}
      <input type={tipo} value={comprador[k] ?? ""} onChange={(e) => setComprador({ ...comprador, [k]: e.target.value })} className={`${caja} mt-1 font-normal`} />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-5" role="dialog" aria-modal="true" aria-label="Comprobante de la venta">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-app p-6">
        {paso === "cargando" ? <p className="text-center text-[13px] text-text-muted">Revisando opciones…</p> : null}

        {paso === "elegir" && opciones ? (
          <>
            <p className="text-[16px] font-bold text-text">¿Qué comprobante deseas generar?</p>
            <p className="mt-1 text-[12.5px] text-text-faint">Total de la venta: {formatCOP(total)}</p>
            <div className="mt-4 flex flex-col gap-2">
              <Button disabled={!opciones.factura.permitida} onClick={elegirFactura}>Emitir factura electrónica</Button>
              {!opciones.factura.permitida ? <p className="text-[11.5px] text-text-faint">{opciones.factura.motivo}</p> : null}
              <Button variant="secondary" disabled={!opciones.interno.permitida || ocupado} loading={ocupado} onClick={elegirInterno}>Generar comprobante interno</Button>
              {!opciones.interno.permitida ? <p className="text-[11.5px] text-text-faint">{opciones.interno.motivo ?? "Para esta venta debes emitir factura electrónica."}</p> : null}
            </div>
            <p className="mt-3 text-[11.5px] text-text-faint">El comprobante interno NO es factura electrónica ni documento equivalente y no se transmite a la DIAN.</p>
          </>
        ) : null}

        {paso === "datos" ? (
          <>
            <p className="text-[16px] font-bold text-text">Datos del cliente para la factura</p>
            <p className="mt-2 rounded-lg bg-warning/10 p-2 text-[12px] text-text">Recuerda validar con tu cliente que estos datos estén correctos antes de emitir la factura.</p>
            {origen === "CRM_SIN_IDENTIFICACION" ? <p className="mt-2 text-[11.5px] text-text-faint">Tu cliente existe, pero aún no tiene documento de identidad guardado.</p> : null}
            <div className="mt-3 grid gap-2">
              <label className="block text-[12px] font-semibold text-text-muted">Tipo de documento
                <select value={comprador.tipo_documento} onChange={(e) => setComprador({ ...comprador, tipo_documento: e.target.value })} className={`${caja} mt-1 font-normal`}>{TIPOS_DOC.map((t) => <option key={t}>{t}</option>)}</select>
              </label>
              {campo("numero", "Número de documento")}
              {comprador.tipo_documento === "NIT" ? campo("dv", "Dígito de verificación") : null}
              {campo("razon_social", "Nombre o razón social")}
              {campo("email", "Correo electrónico", "email")}
              {campo("telefono", "Teléfono (opcional)", "tel")}
              {campo("direccion", "Dirección (opcional)")}
            </div>
            <label className="mt-3 flex items-start gap-2 text-[12px] text-text-muted">
              <input type="checkbox" checked={guardarCliente} onChange={(e) => setGuardarCliente(e.target.checked)} className="mt-0.5" />
              Autorizo actualizar también la ficha del cliente con estos datos (si no lo marcas, los cambios aplican solo a esta factura).
            </label>
            {error ? <p className="mt-3 text-[12.5px] font-semibold text-danger">{error}</p> : null}
            <Button className="mt-4 w-full" loading={ocupado} onClick={revisar}>Revisar resumen</Button>
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setPaso("elegir")}>Volver</Button>
          </>
        ) : null}

        {paso === "resumen" && doc ? (
          <>
            <p className="text-[16px] font-bold text-text">Resumen de la factura</p>
            <div className="mt-3 flex flex-col gap-1.5 text-[12.5px]">
              <div className="flex justify-between"><span className="text-text-faint">Cliente</span><span className="font-bold text-text">{doc.comprador?.razon_social}</span></div>
              <div className="flex justify-between"><span className="text-text-faint">Total</span><span className="font-bold text-text">{formatCOP(Number(doc.totales.total ?? total))}</span></div>
              <p className="text-[11.5px] text-text-faint">La propina no hace parte de la factura. Al confirmar se asigna el consecutivo y la factura se envía a validación; no se puede editar después.</p>
            </div>
            {error ? <p className="mt-3 text-[12.5px] font-semibold text-danger">{error}</p> : null}
            <Button className="mt-4 w-full" loading={ocupado} disabled={ocupado} onClick={emitir}>Confirmar y emitir factura</Button>
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setPaso("datos")}>Corregir datos</Button>
          </>
        ) : null}

        {paso === "hecho" && doc ? (
          <>
            <p className="text-[16px] font-bold text-text">{doc.tipo === "FACTURA" ? "Factura en proceso" : "Comprobante interno generado"}</p>
            <p className="mt-2 text-[12.5px] text-text-muted">
              {doc.tipo === "FACTURA"
                ? "Enviamos la factura a validación. Que se haya enviado NO significa que la DIAN ya la aceptó: verás el estado real en Facturación."
                : `Comprobante interno N.º ${doc.numero_interno}. No es factura electrónica ni documento equivalente.`}
            </p>
            <Link href="/panel/facturacion" className="mt-3 block text-center text-[12.5px] font-semibold text-primary">Ver en Facturación</Link>
            <Button className="mt-3 w-full" onClick={onCerrar}>Listo</Button>
          </>
        ) : null}

        {paso !== "hecho" && paso !== "cargando" ? (
          <button type="button" onClick={onCerrar} className="mt-3 w-full text-center text-[12px] text-text-faint underline">Decidir después (queda pendiente en Facturación)</button>
        ) : null}
      </div>
    </div>
  );
}
