"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatCOP } from "@/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { registrarDevolucionPOS } from "../actions";
import { detalleVenta, listarVentas, type DetalleVenta, type VentaResumen } from "./actions";

const caja = "h-10 w-full rounded-lg border border-border bg-bg px-2 text-[12.5px] text-text";
const ESTADO_DOC: Record<string, string> = { ACEPTADA: "Aceptada por la DIAN", BORRADOR: "Borrador", EN_COLA: "En cola", ENVIANDO: "Enviando", EN_VALIDACION: "En validación", RECHAZADA: "Rechazada", ERROR_TECNICO: "Error técnico", GENERADO: "Comprobante interno" };

/** Monto de la devolución: suma de lo elegido, ajustada por el descuento proporcional de la venta (cobrado / bruto). Solo para MOSTRAR; la base lo valida. */
export function calcularMontoDevolucion(d: Pick<DetalleVenta, "bruto" | "cobrado">, elegido: number) {
  const factor = d.bruto > 0 ? Math.min(1, d.cobrado / d.bruto) : 1;
  return Math.round(elegido * factor);
}

function DialogoDevolucion({ venta, onCerrar, onHecho }: { venta: VentaResumen; onCerrar: () => void; onHecho: () => void }) {
  const [d, setD] = useState<DetalleVenta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [medio, setMedio] = useState<"EFECTIVO" | "DATAFONO_PROPIO">("EFECTIVO");
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [clave] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let vigente = true;
    void detalleVenta(venta.id).then((r) => { if (!vigente) return; if (r.ok) setD(r.data); else setError(r.error); });
    return () => { vigente = false; };
  }, [venta.id]);

  const elegido = useMemo(() => (d ? d.lineas.reduce((a, l) => a + (sel[l.clave] ?? 0) * l.precio, 0) : 0), [d, sel]);
  const disponible = d ? d.cobrado - d.devuelto : 0;
  const monto = d ? Math.min(calcularMontoDevolucion(d, elegido), disponible) : 0;
  const ratio = d && d.cobrado > 0 ? monto / d.cobrado : 0;
  const total = d != null && monto === disponible && monto > 0;

  async function confirmar() {
    if (!d || monto <= 0) return;
    if (motivo.trim().length < 5) return setError("Escribe el motivo de la devolución (mínimo 5 caracteres).");
    setOcupado(true);
    setError(null);
    const r = await registrarDevolucionPOS({
      reservaId: d.reservaId, tipo: total ? "TOTAL" : "PARCIAL", monto, medio, motivo: motivo.trim(), claveIdempotencia: clave,
      items: d.lineas.filter((l) => l.productoId && (sel[l.clave] ?? 0) > 0).map((l) => ({ productoId: l.productoId!, cantidad: sel[l.clave] })),
    });
    setOcupado(false);
    if (!r.ok) return setError(r.error);
    toast.success(r.data.repetida ? "Esa devolución ya estaba registrada." : "Devolución registrada.");
    onHecho();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Devolución">
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-bg p-4">
        <p className="text-[15px] font-bold text-text">Devolución · {new Date(venta.hora_inicio).toLocaleDateString("es-CO")} · {formatCOP(venta.total)}</p>
        {!d && !error ? <p className="mt-3 text-[12.5px] text-text-muted">Cargando…</p> : null}
        {d ? (
          <>
            <p className="mt-1 text-[12px] text-text-muted">Cobrado {formatCOP(d.cobrado)} · ya devuelto {formatCOP(d.devuelto)} · disponible {formatCOP(disponible)}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {d.lineas.map((l) => {
                const max = l.cantidad - l.devueltas;
                return (
                  <li key={l.clave} className="flex items-center justify-between gap-2 text-[12.5px]">
                    <span className="min-w-0 flex-1">{l.descripcion} <span className="text-text-faint">({l.tipo === "SERVICIO" ? "servicio" : `${l.cantidad} u.`}) · {formatCOP(l.precio)}</span></span>
                    <select aria-label={`Cantidad a devolver de ${l.descripcion}`} disabled={max <= 0} value={sel[l.clave] ?? 0} onChange={(e) => setSel({ ...sel, [l.clave]: Number(e.target.value) })} className="h-9 w-20 rounded-lg border border-border bg-bg px-1">
                      {Array.from({ length: max + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}
                    </select>
                  </li>
                );
              })}
            </ul>
            <button type="button" className="mt-2 text-[12px] font-semibold text-text-muted underline" onClick={() => setSel(Object.fromEntries(d.lineas.map((l) => [l.clave, l.cantidad - l.devueltas])))}>Devolver todo lo pendiente</button>

            <div className="mt-3 rounded-lg border border-border p-3 text-[12.5px]">
              <p className="font-bold text-text">Devolución: {formatCOP(monto)}</p>
              {d.comisiones.length > 0 ? (
                <p className="mt-1 text-text-muted">Comisión: se ajusta proporcionalmente ({Math.round(ratio * 100)} %): {d.comisiones.map((c) => `${c.staff} −${formatCOP(Math.round(c.comision * ratio))}`).join(", ")}. La comisión original se conserva y el ajuste queda pendiente de liquidar.</p>
              ) : null}
              <p className="mt-1 text-text-muted">
                {d.factura
                  ? `Factura ${d.factura.numero ?? ""}: ${ESTADO_DOC[d.factura.estado] ?? d.factura.estado}.${d.factura.estado === "ACEPTADA" ? " Se prepara una nota crédito; NO se envía a KIAI hasta que KIAI confirme el procedimiento. Queda marcada para revisión." : ""}`
                  : d.comprobanteInterno ? "Esta venta tiene comprobante interno: no genera nota crédito electrónica." : "Esta venta no tiene documento electrónico: no genera nota crédito."}
              </p>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="text-[12px] font-semibold text-text-muted">Cómo se devuelve el dinero
                <select value={medio} onChange={(e) => setMedio(e.target.value as typeof medio)} className={`${caja} mt-1 font-normal`}><option value="EFECTIVO">Efectivo</option><option value="DATAFONO_PROPIO">Datáfono propio</option></select>
              </label>
              <label className="text-[12px] font-semibold text-text-muted">Motivo
                <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} className={`${caja} mt-1 font-normal`} />
              </label>
            </div>
          </>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-[12.5px] text-red-600">{error}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCerrar} disabled={ocupado}>Cancelar</Button>
          <Button onClick={confirmar} loading={ocupado} disabled={!d || monto <= 0}>Registrar devolución</Button>
        </div>
      </div>
    </div>
  );
}

export function ListaVentas({ negocioId, inicial, error, puedeDevolver }: { negocioId: string; inicial: VentaResumen[]; error: string | null; puedeDevolver: boolean }) {
  const [ventas, setVentas] = useState(inicial);
  const [activa, setActiva] = useState<VentaResumen | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-[20px] font-bold text-text">Historial de ventas</h1>
        <p className="mt-1 text-[12.5px] text-text-muted">Ventas cobradas. Desde aquí puedes registrar devoluciones totales o parciales.{!puedeDevolver ? " Las devoluciones están en los planes Studio, Prestige y Signature." : ""}</p>
      </div>
      {error ? <p role="alert" className="text-[12.5px] text-red-600">{error}</p> : null}
      {ventas.length === 0 && !error ? <Card><p className="text-[12.5px] text-text-muted">Aún no hay ventas cobradas.</p></Card> : null}
      {ventas.map((v) => (
        <Card key={v.id}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-bold text-text">{v.cliente ?? "Cliente"} · {new Date(v.hora_inicio).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" })}</p>
              <p className="text-[12px] text-text-muted">Cobrado {formatCOP(v.cobrado)}{v.devuelto > 0 ? ` · devuelto ${formatCOP(v.devuelto)}` : ""} · {v.documento ? `${v.documento.tipo === "FACTURA" ? "Factura" : "Comprobante interno"} ${v.documento.numero ?? ""} (${ESTADO_DOC[v.documento.estado] ?? v.documento.estado})` : "Sin documento"}</p>
            </div>
            <Button size="sm" variant="secondary" disabled={!puedeDevolver || v.cobrado - v.devuelto <= 0} onClick={() => setActiva(v)}>Devolución</Button>
          </div>
        </Card>
      ))}
      {activa ? <DialogoDevolucion venta={activa} onCerrar={() => setActiva(null)} onHecho={async () => { setActiva(null); const r = await listarVentas(negocioId); if (r.ok) setVentas(r.data.ventas); }} /> : null}
    </div>
  );
}
