"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatCOP } from "@/lib/utils";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { guardarPerfilTributario, type DocumentoFiscal } from "./actions";
import { iniciarPagoAdicionalFacturacionBold } from "./bold-actions";

const ESTADOS_HAB: Record<string, string> = {
  SIN_CONFIGURAR: "Sin configurar", INCOMPLETO: "Datos incompletos", PENDIENTE_AUTORIZACION: "Pendiente de autorización de StylerNow",
  HABILITACION_PRUEBAS: "Habilitación en pruebas", HABILITADO_PRODUCCION: "Habilitado en producción", SUSPENDIDO: "Suspendido", ERROR: "Error de habilitación",
};
const ESTADOS_ADICIONAL: Record<string, string> = {
  NO_CONTRATADO: "No contratado", PENDIENTE_PAGO: "Pendiente de pago", ACTIVO: "Activo", PAGO_VENCIDO: "Pago vencido", SUSPENDIDO: "Suspendido", CANCELADO: "Cancelado",
};
const ESTADOS_DOC: Record<string, string> = {
  GENERADO: "Generado", BORRADOR: "Borrador", PREPARADA: "Preparada", EN_COLA: "En cola", ENVIANDO: "Enviando", EN_VALIDACION: "En proceso de validación",
  ACEPTADA: "Aceptada por la DIAN", RECHAZADA: "Rechazada", ERROR_TECNICO: "Error técnico",
};
const caja = "h-10 w-full rounded-lg border border-border bg-bg px-2 text-[12.5px] text-text";

interface Perfil { nit?: string; dv?: string; razon_social?: string; tipo_identificacion?: string; responsabilidades?: string[]; direccion?: string; ciudad?: string; email?: string; rut_cargado?: boolean;
  obligacion_facturar?: string; obligacion_fuente?: string; obligacion_at?: string; siempre_emitir?: boolean; responsable_iva?: boolean; estado_habilitacion?: string; ambiente?: string }

export function VistaFacturacion({ negocioId, esDueno, perfil, adicional, documentos, pendientes, busqueda }: {
  negocioId: string; esDueno: boolean; perfil: Perfil | null; adicional: { estado: string; precio_mensual: number; activo_hasta: string | null } | null;
  documentos: DocumentoFiscal[]; pendientes: Array<{ id: string; hora_inicio: string; monto_total: number }>; busqueda: string;
}) {
  const [p, setP] = useState<Perfil>({ tipo_identificacion: "NIT", obligacion_facturar: "INDETERMINADA", siempre_emitir: false, responsable_iva: false, rut_cargado: false, ...perfil });
  const [ocupado, setOcupado] = useState(false);
  const estadoAdicional = adicional?.estado ?? "NO_CONTRATADO";
  const estadoHab = perfil?.estado_habilitacion ?? "SIN_CONFIGURAR";

  async function guardar() {
    setOcupado(true);
    const r = await guardarPerfilTributario(negocioId, { ...p, responsabilidades: p.responsabilidades ?? [] });
    setOcupado(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Datos fiscales guardados.");
  }
  /** Pago con Bold: el servidor fija el monto y crea el enlace; el servicio se activa solo cuando Bold confirma el pago. */
  async function pagarConBold() {
    setOcupado(true);
    const r = await iniciarPagoAdicionalFacturacionBold(negocioId);
    if (!r.ok) {
      setOcupado(false);
      return toast.error(r.mensaje);
    }
    window.location.href = r.url;
  }
  const campo = (k: keyof Perfil, etiqueta: string) => (
    <label className="block text-[12px] font-semibold text-text-muted">{etiqueta}
      <input disabled={!esDueno} value={String(p[k] ?? "")} onChange={(e) => setP({ ...p, [k]: e.target.value })} className={`${caja} mt-1 font-normal`} />
    </label>
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[20px] font-bold text-text">Facturación electrónica</h1>
        <p className="mt-1 text-[12.5px] text-text-muted">Solo se factura electrónicamente por esta vía: el POS no emite documento electrónico. El comprobante interno no es factura ni documento equivalente.</p>
      </div>

      <Card>
        <p className="text-[13px] font-bold text-text">Adicional Facturación electrónica</p>
        <p className="mt-1 text-[12.5px] text-text-muted">Estado: <strong>{ESTADOS_ADICIONAL[estadoAdicional]}</strong> · {formatCOP(adicional?.precio_mensual ?? 109900)}/mes, sujeto a habilitación y condiciones. Incluye la integración con tu NIT, no documentos ilimitados.</p>
        {["NO_CONTRATADO", "CANCELADO", "PENDIENTE_PAGO", "PAGO_VENCIDO"].includes(estadoAdicional) ? (
          <Button className="mt-3" disabled={!esDueno} loading={ocupado} onClick={pagarConBold}>
            {estadoAdicional === "PAGO_VENCIDO" ? "Renovar con Bold" : "Contratar y pagar con Bold"} · {formatCOP(adicional?.precio_mensual ?? 109900)}
          </Button>
        ) : null}
        {estadoAdicional === "ACTIVO" && adicional?.activo_hasta ? (
          <p className="mt-2 text-[12px] text-text-faint">Vigente hasta el {new Date(adicional.activo_hasta).toLocaleDateString("es-CO")}. Podrás renovarlo en los 7 días anteriores.</p>
        ) : null}
        {estadoAdicional === "PENDIENTE_PAGO" ? <p className="mt-2 text-[12px] text-text-faint">Pendiente de pago: se activa automáticamente cuando Bold confirme el pago. El dinero es de TAWILSTACK por el servicio; no es dinero de tus clientes.</p> : null}
        {estadoAdicional === "SUSPENDIDO" ? <p className="mt-2 text-[12px] text-text-faint">Servicio suspendido. Escríbele a soporte.</p> : null}
      </Card>

      <Card>
        <p className="text-[13px] font-bold text-text">Datos fiscales de tu negocio</p>
        <p className="mt-1 text-[12.5px] text-text-muted">Estado de habilitación: <strong>{ESTADOS_HAB[estadoHab]}</strong>{perfil?.ambiente ? ` · Ambiente ${perfil.ambiente === "PRODUCCION" ? "producción" : "pruebas"}` : ""}. La puesta en producción requiere autorización verificada de StylerNow.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {campo("nit", "NIT")}{campo("dv", "Dígito de verificación")}{campo("razon_social", "Razón social")}{campo("direccion", "Dirección fiscal")}{campo("ciudad", "Ciudad")}{campo("email", "Correo fiscal")}
        </div>
        <label className="mt-3 flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" disabled={!esDueno} checked={!!p.rut_cargado} onChange={(e) => setP({ ...p, rut_cargado: e.target.checked })} /> Tengo el RUT actualizado</label>
        <label className="mt-1 flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" disabled={!esDueno} checked={!!p.responsable_iva} onChange={(e) => setP({ ...p, responsable_iva: e.target.checked })} /> Soy responsable de IVA</label>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="block text-[12px] font-semibold text-text-muted">¿Estás obligado a facturar electrónicamente?
            <select disabled={!esDueno} value={p.obligacion_facturar} onChange={(e) => setP({ ...p, obligacion_facturar: e.target.value })} className={`${caja} mt-1 font-normal`}>
              <option value="INDETERMINADA">No lo sé / por confirmar</option><option value="OBLIGADO">Sí, estoy obligado</option><option value="NO_OBLIGADO">No estoy obligado</option>
            </select>
          </label>
          {p.obligacion_facturar !== "INDETERMINADA" ? campo("obligacion_fuente", "¿De dónde sale esta determinación? (contador, RUT…)") : null}
        </div>
        <p className="mt-1 text-[11.5px] text-text-faint">StylerNow no determina por ti si estás obligado: si queda sin definir, el comprobante interno permanece deshabilitado.</p>
        <label className="mt-2 flex items-center gap-2 text-[12.5px] text-text-muted"><input type="checkbox" disabled={!esDueno} checked={!!p.siempre_emitir} onChange={(e) => setP({ ...p, siempre_emitir: e.target.checked })} /> Siempre emitir factura electrónica (sin comprobante interno)</label>
        {esDueno ? <Button className="mt-4" loading={ocupado} onClick={guardar}>Guardar datos fiscales</Button> : <p className="mt-3 text-[12px] text-text-faint">Solo el dueño puede cambiar estos datos.</p>}
      </Card>

      {pendientes.length > 0 ? (
        <Card>
          <p className="text-[13px] font-bold text-text">Ventas sin comprobante decidido</p>
          <ul className="mt-2 flex flex-col gap-1 text-[12.5px] text-text-muted">
            {pendientes.slice(0, 10).map((v) => <li key={v.id}>{new Date(v.hora_inicio).toLocaleDateString("es-CO")} · {formatCOP(Number(v.monto_total))} — retómala desde Caja o el historial de ventas.</li>)}
          </ul>
        </Card>
      ) : null}

      <Card>
        <p className="text-[13px] font-bold text-text">Historial de documentos</p>
        <form className="mt-2 flex gap-2" action="/panel/facturacion">
          <input name="q" defaultValue={busqueda} placeholder="Cliente, número o CUFE" className={caja} />
          <Button type="submit" variant="secondary">Buscar</Button>
        </form>
        {documentos.length === 0 ? <p className="mt-3 text-[12.5px] text-text-faint">Aún no hay documentos.</p> : (
          <ul className="mt-3 flex flex-col divide-y divide-border">
            {documentos.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                <span className="text-text">
                  {d.tipo === "FACTURA" ? `Factura ${d.prefijo ?? ""}${d.consecutivo ?? ""}` : d.tipo === "NOTA_CREDITO" ? "Nota crédito" : `Comprobante interno N.º ${d.numero_interno}`}
                  {d.comprador?.razon_social ? ` · ${d.comprador.razon_social}` : ""}
                </span>
                <span className="flex items-center gap-3">
                  <strong className={d.estado === "RECHAZADA" || d.estado === "ERROR_TECNICO" ? "text-danger" : "text-text"}>{ESTADOS_DOC[d.estado] ?? d.estado}</strong>
                  {d.tipo === "COMPROBANTE_INTERNO" ? <Link className="font-semibold text-primary" href={`/panel/facturacion/interno/${d.id}`}>Ver / imprimir</Link> : null}
                  {d.tipo === "FACTURA" && d.estado === "ACEPTADA" ? <Link className="font-semibold text-primary" href={`/api/fe/documento/${d.id}/pdf`}>Descargar PDF</Link> : null}
                </span>
                {d.motivo_rechazo ? <span className="w-full text-[11.5px] text-danger">{d.motivo_rechazo}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
