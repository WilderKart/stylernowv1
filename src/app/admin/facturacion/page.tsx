import { requireSuperSU } from "@/lib/auth/require-supersu";
import { configFacturacion } from "@/lib/facturacion/config";
import { crearProveedor } from "@/lib/facturacion/proveedores";
import { rpcFiscal } from "@/lib/facturacion/repositorio";
import Link from "next/link";
import { EncabezadoAdmin } from "../_componentes/encabezado-admin";
import { Caja, TituloCaja } from "../_componentes/ui-admin";
import { BotonProcesar, CAMPO, FormularioFiscal } from "./controles";
import { listarDocumentos, tabla, type FiltrosFiscales, type Fila } from "./datos";

export const dynamic = "force-dynamic";
export const metadata = { title: "Facturación electrónica" };

const ESTADOS = ["PENDIENTE_DATOS", "PENDIENTE_CONFIG", "PENDIENTE", "EMITIENDO", "EN_VALIDACION", "VALIDADA", "RECHAZADA", "INCIERTA", "REVISION_MANUAL", "ERROR_NO_RECUPERABLE"];
const ALERTAS: Record<string, string> = {
  atrasados: "Pendientes demasiado antiguos", rechazados: "Rechazados por la DIAN", inciertos: "Con resultado incierto", revision: "En revisión manual",
  sin_datos: "Sin datos del adquirente", sin_config: "Sin configuración aprobada", correo_fallido: "Correos fallidos o rebotados",
  numeracion_baja: "Numeración por agotarse", resolucion_por_vencer: "Resoluciones por vencer", cobros_en_revision: "Cobros en revisión", sin_clasificar: "Cobros sin clasificar (30 días)",
};
const pesos = (v: unknown) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(v));
const s = (v: unknown) => (v == null ? "" : String(v));

export default async function AdminFacturacionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireSuperSU();
  const filtros: FiltrosFiscales = await searchParams;
  const cfg = configFacturacion();
  const entorno = cfg.activa ? cfg.entorno : "SANDBOX";

  const instalado = await tabla("facturacion_control").select("*").limit(1);
  if (instalado.error) {
    return (
      <main className="w-full min-w-0 max-w-6xl flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-10 2xl:max-w-[1400px]">
        <EncabezadoAdmin seccion="Facturación" titulo="Módulo sin" resaltado="instalar." descripcion="La base de datos todavía no tiene las migraciones 219 a 221." />
      </main>
    );
  }
  const control = instalado.data?.[0] ?? {};
  const [docs, alertas, revisiones, conceptos, medios, emisores, resoluciones, consumo] = await Promise.all([
    listarDocumentos(filtros),
    rpcFiscal<Record<string, unknown>>("fiscal_alertas", { p_entorno: entorno }),
    tabla("pago_revision").select("id, pago_id, tipo, id_transaccion, detalle, created_at, negocio:negocio_id(nombre)").eq("estado", "ABIERTO").order("created_at", { ascending: false }).limit(50),
    tabla("concepto_facturable").select("*").order("codigo", { ascending: true }),
    tabla("medio_pago_fiscal").select("*").order("tipo_pasarela", { ascending: true }),
    tabla("emisor_fiscal").select("*").eq("activo", true),
    tabla("resolucion_fiscal").select("*").eq("activa", true),
    cfg.activa ? crearProveedor(cfg).consumo().catch(() => null) : Promise.resolve(null),
  ]);
  const emisor = emisores.data?.[0];
  const exportar = new URLSearchParams(Object.entries(filtros).filter((e): e is [string, string] => !!e[1])).toString();

  return (
    <main className="w-full min-w-0 max-w-6xl flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-10 2xl:max-w-[1400px]">
      <EncabezadoAdmin
        seccion="Facturación"
        titulo="Factura electrónica de"
        resaltado="StylerNow."
        descripcion="Solo lo que las barberías le compran a StylerNow. Nunca señas, reservas ni ventas de las barberías."
        acciones={<><BotonProcesar /><Link href={`/admin/facturacion/exportar?${exportar}`} prefetch={false} className="inline-flex min-h-11 items-center border-2 border-border px-3.5 font-mono text-[11.5px] font-bold uppercase text-text">Exportar CSV</Link></>}
      />

      <Caja destacada>
        <TituloCaja>Estado</TituloCaja>
        <div className="space-y-1 p-4 text-[13.5px] text-text sm:p-5">
          <p>{cfg.activa ? `Proveedor ${cfg.proveedor.toUpperCase()} · entorno ${cfg.entorno} · correo: ${cfg.correo}` : `Emisión APAGADA (${cfg.motivo}). Los cobros se siguen encolando.`}</p>
          {consumo ? <p>Consumo del proveedor: {consumo.consumido ?? "?"} de {consumo.limite ?? "?"} documentos.</p> : null}
          {control.pausada ? <p className="font-bold text-danger">Cola PAUSADA: {s(control.pausa_motivo)}</p> : null}
          <ul className="grid gap-1 sm:grid-cols-2">
            {Object.entries(ALERTAS).map(([k, t]) => (
              <li key={k} className={Number(alertas[k]) > 0 ? "font-bold text-danger" : "text-text-muted"}>{t}: {s(alertas[k] ?? 0)}</li>
            ))}
          </ul>
        </div>
        {control.pausada ? <div className="px-4 pb-4 sm:px-5"><FormularioFiscal accion="reanudar" boton="Reanudar cola" confirmar="¿Reanudar la emisión?" /></div> : null}
      </Caja>

      <Caja className="mt-4">
        <TituloCaja>Documentos</TituloCaja>
        <form method="get" className="grid gap-2 p-4 sm:grid-cols-6 sm:p-5">
          <input name="q" defaultValue={filtros.q} placeholder="Negocio, NIT, número, CUFE o id de pago" className={`${CAMPO} sm:col-span-2`} />
          <select name="estado" defaultValue={filtros.estado ?? ""} className={CAMPO}><option value="">Todos los estados</option>{ESTADOS.map((e) => <option key={e}>{e}</option>)}</select>
          <input type="date" name="desde" defaultValue={filtros.desde} className={CAMPO} aria-label="Desde" />
          <input type="date" name="hasta" defaultValue={filtros.hasta} className={CAMPO} aria-label="Hasta" />
          <button className="min-h-11 border-2 border-border font-mono text-[11.5px] font-bold uppercase text-text">Filtrar</button>
        </form>
        <ul className="divide-y-2 divide-border border-t-2 border-border">
          {(docs.data ?? []).length === 0 ? <li className="p-4 text-[13px] text-text-muted">Sin documentos.</li> : null}
          {(docs.data ?? []).map((d: Fila) => (
            <li key={s(d.id)}>
              <Link href={`/admin/facturacion/${s(d.id)}`} className="flex flex-wrap items-center justify-between gap-2 p-4 text-[13px] text-text hover:bg-surface">
                <span className="min-w-0 break-words">
                  <strong>{d.tipo === "FACTURA" ? "FV" : "NC"} {d.numero ? `${s(d.prefijo)}${s(d.numero)}` : "sin número"}</strong> · {s((d.negocio as Fila | null)?.nombre)} · {s(d.concepto)}
                  <span className="block text-[11.5px] text-text-muted">{new Date(s(d.created_at)).toLocaleString("es-CO", { timeZone: "America/Bogota" })} · {s(d.entorno)}{d.motivo_estado ? ` · ${s(d.motivo_estado)}` : ""}</span>
                </span>
                <span className="font-mono text-[11.5px] font-bold">{pesos(d.total)} · {s(d.estado)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Caja>

      <Caja className="mt-4">
        <TituloCaja>Cobros en revisión (doble cobro, montos, reintegros)</TituloCaja>
        <p className="px-4 pt-3 text-[12.5px] text-text-muted sm:px-5">Registrar una decisión solo deja constancia: no devuelve dinero, no activa servicios ni emite documentos. Eso se hace aparte.</p>
        <ul className="space-y-4 p-4 sm:p-5">
          {(revisiones.data ?? []).length === 0 ? <li className="text-[13px] text-text-muted">No hay casos abiertos.</li> : null}
          {(revisiones.data ?? []).map((r: Fila) => (
            <li key={s(r.id)} className="border-2 border-border p-3 text-[12.5px] text-text">
              <p className="font-bold">{s(r.tipo)} · {s((r.negocio as Fila | null)?.nombre)}</p>
              <p className="break-all text-text-muted">Pago {s(r.pago_id)} · transacción {s(r.id_transaccion) || "—"} · {JSON.stringify(r.detalle)}</p>
              <div className="mt-2 max-w-md">
                <FormularioFiscal accion="revision" id={s(r.id)} boton="Registrar decisión" confirmar="La decisión queda registrada de forma permanente. ¿Continuar?">
                  <select name="decision" className={CAMPO}><option value="REINTEGRAR">Decidido: reintegrar (hazlo en Mercado Pago)</option><option value="APLICAR_MANUALMENTE">Decidido: aplicar a mano</option><option value="NOTA_CREDITO">Decidido: gestionar nota crédito</option><option value="SIN_ACCION">Sin acción</option></select>
                </FormularioFiscal>
              </div>
            </li>
          ))}
        </ul>
      </Caja>

      <details className="mt-4 border-2 border-border p-4">
        <summary className="cursor-pointer font-mono text-[12.5px] font-bold uppercase text-text">Configuración (emisor, resolución, impuestos, medios de pago)</summary>
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <section>
            <h3 className="mb-2 font-bold text-text">Emisor {emisor ? `· ${s(emisor.nit)}-${s(emisor.dv)} ${emisor.rut_verificado ? "(RUT verificado)" : "(SIN verificar)"}` : "· sin configurar"}</h3>
            <FormularioFiscal accion="emisor" boton="Guardar emisor" confirmar="¿Guardar los datos del emisor?">
              <input name="nit" className={CAMPO} placeholder="NIT sin dígito" defaultValue={s(emisor?.nit)} required />
              <input name="dv" className={CAMPO} placeholder="DV" maxLength={1} defaultValue={s(emisor?.dv)} required />
              <input name="razon_social" className={CAMPO} placeholder="Razón social según RUT" defaultValue={s(emisor?.razon_social)} required />
              <input name="rut_verificado_por" className={CAMPO} placeholder="Quién cotejó el RUT" defaultValue={s(emisor?.rut_verificado_por)} />
              <label className="flex gap-2 text-[13px] text-text"><input type="checkbox" name="rut_verificado" defaultChecked={Boolean(emisor?.rut_verificado)} /> Cotejado contra el RUT vigente</label>
            </FormularioFiscal>
          </section>
          <section>
            <h3 className="mb-2 font-bold text-text">Resoluciones activas</h3>
            <ul className="mb-2 text-[12.5px] text-text-muted">{(resoluciones.data ?? []).map((r) => <li key={s(r.id)}>{s(r.entorno)} · {s(r.tipo)} · {s(r.prefijo)} {s(r.siguiente)}/{s(r.hasta)} · vence {s(r.vigente_hasta)}</li>)}</ul>
            <FormularioFiscal accion="resolucion" boton="Activar resolución" confirmar="Reemplaza la resolución activa del mismo tipo y entorno. ¿Continuar?">
              <select name="entorno" className={CAMPO}><option>SANDBOX</option><option>PRODUCCION</option></select>
              <select name="tipo" className={CAMPO}><option>FACTURA</option><option>NOTA_CREDITO</option></select>
              <input name="numero_resolucion" className={CAMPO} placeholder="Número de resolución" required />
              <input name="prefijo" className={CAMPO} placeholder="Prefijo (máx. 4)" maxLength={4} />
              <input name="desde" type="number" className={CAMPO} placeholder="Desde" required />
              <input name="hasta" type="number" className={CAMPO} placeholder="Hasta" required />
              <input name="siguiente" type="number" className={CAMPO} placeholder="Siguiente número" required />
              <input name="vigente_desde" type="date" className={CAMPO} aria-label="Vigente desde" required />
              <input name="vigente_hasta" type="date" className={CAMPO} aria-label="Vigente hasta" required />
            </FormularioFiscal>
          </section>
          <section className="lg:col-span-2">
            <h3 className="mb-2 font-bold text-text">Matriz tributaria (la aprueba el contador; sin aprobación no se emite)</h3>
            <div className="grid gap-4 md:grid-cols-2">
              {(conceptos.data ?? []).map((c) => (
                <details key={s(c.codigo)} className="border-2 border-border p-3">
                  <summary className="cursor-pointer text-[13px] text-text">{s(c.codigo)} · {c.aprobado ? `aprobado (${s(c.tratamiento_iva)}, v${s(c.version)})` : "PENDIENTE"}</summary>
                  <div className="mt-2">
                    <FormularioFiscal accion="concepto" boton="Guardar" confirmar={`¿Guardar el tratamiento de ${s(c.codigo)}?`}>
                      <input type="hidden" name="codigo" value={s(c.codigo)} />
                      <input name="descripcion" className={CAMPO} defaultValue={s(c.descripcion)} />
                      <select name="tratamiento_iva" className={CAMPO} defaultValue={s(c.tratamiento_iva)}><option value="">Tratamiento de IVA…</option><option>GRAVADO</option><option>EXENTO</option><option>EXCLUIDO</option></select>
                      <input name="tarifa_iva" type="number" step="0.01" className={CAMPO} placeholder="Tarifa % (solo gravado)" defaultValue={s(c.tarifa_iva)} />
                      <label className="flex gap-2 text-[13px] text-text"><input type="checkbox" name="precio_incluye_iva" defaultChecked={Boolean(c.precio_incluye_iva)} /> El precio cobrado incluye el IVA</label>
                      <select name="momento_emision" className={CAMPO} defaultValue={s(c.momento_emision)}><option value="">Momento de emisión…</option><option value="AL_PAGO">Al pago</option><option value="AL_CONSUMO">Al consumo (no implementado)</option></select>
                      <input name="aprobado_por" className={CAMPO} placeholder="Contador que aprueba" defaultValue={s(c.aprobado_por)} />
                      <input name="evidencia" className={CAMPO} placeholder="Evidencia (acta, concepto)" defaultValue={s(c.evidencia)} />
                      <input name="vigente_desde" type="date" className={CAMPO} defaultValue={s(c.vigente_desde)} aria-label="Vigente desde" />
                      <label className="flex gap-2 text-[13px] text-text"><input type="checkbox" name="aprobado" defaultChecked={Boolean(c.aprobado)} /> Aprobado para emitir</label>
                    </FormularioFiscal>
                  </div>
                </details>
              ))}
            </div>
          </section>
          <section>
            <h3 className="mb-2 font-bold text-text">Medios de pago (código DIAN)</h3>
            <ul className="mb-2 text-[12.5px] text-text-muted">{(medios.data ?? []).map((m) => <li key={s(m.tipo_pasarela)}>{s(m.tipo_pasarela)}: {m.aprobado ? s(m.codigo_dian) : "pendiente"}</li>)}</ul>
            <FormularioFiscal accion="medio" boton="Guardar medio" confirmar="¿Guardar el código del medio de pago?">
              <select name="tipo_pasarela" className={CAMPO}>{(medios.data ?? []).map((m) => <option key={s(m.tipo_pasarela)}>{s(m.tipo_pasarela)}</option>)}</select>
              <input name="codigo_dian" className={CAMPO} placeholder="Código DIAN (48, 49, 47, 42, ZZZ…)" />
              <input name="aprobado_por" className={CAMPO} placeholder="Contador que aprueba" />
            </FormularioFiscal>
          </section>
          <section>
            <h3 className="mb-2 font-bold text-text">Ajustes de la cola</h3>
            <FormularioFiscal accion="control" boton="Guardar ajustes" confirmar="¿Aplicar estos ajustes?">
              <label className="text-[12.5px] text-text">Exigir datos fiscales antes de pagar<select name="exigir_perfil" className={CAMPO} defaultValue={control.exigir_perfil_antes_de_pagar ? "si" : "no"}><option value="no">No</option><option value="si">Sí</option></select></label>
              <label className="text-[12.5px] text-text">Pausar la emisión<select name="pausar" className={CAMPO} defaultValue={control.pausada ? "si" : "no"}><option value="no">No</option><option value="si">Sí</option></select></label>
            </FormularioFiscal>
          </section>
          <section>
            <h3 className="mb-2 font-bold text-text">Registrar transferencia ya verificada</h3>
            <FormularioFiscal accion="transferencia" boton="Registrar" confirmar="Confirmas que el dinero está en la cuenta de StylerNow. ¿Registrar?">
              <input name="negocio_id" className={CAMPO} placeholder="Id del negocio" required />
              <select name="concepto" className={CAMPO}>{["PLAN", "UPGRADE", "STAFF_EXTRA", "SEDE_EXTRA", "MI_MARCA", "ADS_RECARGA"].map((c) => <option key={c}>{c}</option>)}</select>
              <input name="monto" type="number" min="1" className={CAMPO} placeholder="Monto COP" required />
              <input name="referencia" className={CAMPO} placeholder="Referencia del comprobante" minLength={6} required />
              <input name="plan" className={CAMPO} placeholder="Plan (opcional)" />
              <select name="ciclo" className={CAMPO}><option value="">Ciclo…</option><option>MENSUAL</option><option>ANUAL</option></select>
              <select name="entorno" className={CAMPO}><option>SANDBOX</option><option>PRODUCCION</option></select>
            </FormularioFiscal>
          </section>
          <section>
            <h3 className="mb-2 font-bold text-text">Reintegro de una transferencia</h3>
            <FormularioFiscal accion="reembolso" boton="Confirmar reintegro" confirmar="Confirmas que el dinero YA fue devuelto. Genera una nota crédito. ¿Continuar?">
              <input name="pago_id" className={CAMPO} placeholder="Id del pago" required />
              <input name="monto" type="number" min="1" className={CAMPO} placeholder="Monto devuelto" required />
              <input name="referencia" className={CAMPO} placeholder="Referencia de la devolución" required />
            </FormularioFiscal>
          </section>
        </div>
      </details>
    </main>
  );
}
