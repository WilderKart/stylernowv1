"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { toast } from "sonner";
import { activarWompi, eliminarWompi, guardarCredencialesWompi, probarConexionWompi, type EstadoWompi } from "./wompi-actions";

const caja = "h-10 w-full rounded-lg border border-border bg-bg px-2 text-[12.5px] text-text font-normal";
const ESTADOS: Record<EstadoWompi["estado"], string> = { NO_CONFIGURADO: "Sin configurar", GUARDADA: "Llaves guardadas · falta probar la conexión", VERIFICADA: "Conexión verificada · falta activar", ACTIVA: "Activa: tus clientes pueden pagar en línea" };

export function WompiConfig({ estado }: { estado: EstadoWompi }) {
  const [f, setF] = useState({ llavePublica: "", llavePrivada: "", secretoIntegridad: "", secretoEventos: "" });
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);

  async function correr(nombre: string, fn: () => Promise<{ ok: boolean; error?: string; mensaje?: string }>, exito: string) {
    setOcupado(nombre); setMensaje(null);
    const r = await fn();
    setOcupado(null);
    setMensaje({ ok: r.ok, texto: r.ok ? (r.mensaje ?? exito) : (r.error ?? "No se pudo completar.") });
    if (r.ok) toast.success(r.mensaje ?? exito);
    return r;
  }
  async function guardar() {
    const r = await correr("guardar", () => guardarCredencialesWompi(f), "Llaves guardadas. Ahora prueba la conexión.");
    if (r.ok) setF({ llavePublica: "", llavePrivada: "", secretoIntegridad: "", secretoEventos: "" });   // los secretos no se quedan en pantalla
  }
  const copiar = async () => { await navigator.clipboard.writeText(estado.webhookUrl); toast.success("URL copiada."); };
  const campo = (k: keyof typeof f, etiqueta: string, secreto: boolean, ph: string) => (
    <label className="block text-[12px] font-semibold text-text-muted">{etiqueta}
      <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} type={secreto ? "password" : "text"} autoComplete="off" spellCheck={false} placeholder={ph} className={`${caja} mt-1`} />
    </label>
  );
  const completo = Object.values(f).every((v) => v.trim());

  return (
    <Card className="mb-6">
      <p className="text-[13px] font-bold text-text">Pagos en línea con Wompi (tu propia cuenta)</p>
      <p className="mt-1 text-[12.5px] text-text-muted">Tarjetas, PSE y Nequi. El dinero llega directo a tu cuenta de Wompi; StylerNow no cobra comisión ni lo retiene. Estado: <strong>{ESTADOS[estado.estado]}</strong>
        {estado.llavePublica ? ` · llave ${estado.llavePublica} (${estado.entorno === "PRODUCCION" ? "producción" : "pruebas"})` : ""}.</p>
      {estado.ultimoError ? <p role="alert" className="mt-1 text-[12px] text-danger">{estado.ultimoError}</p> : null}

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {campo("llavePublica", "Llave pública", false, "pub_prod_…")}
        {campo("llavePrivada", "Llave privada", true, "prv_prod_…")}
        {campo("secretoIntegridad", "Secreto de integridad", true, "prod_integrity_…")}
        {campo("secretoEventos", "Secreto de eventos", true, "prod_events_…")}
      </div>
      <p className="mt-1 text-[11.5px] text-text-faint">Las llaves se cifran al guardarlas y nunca vuelven a mostrarse. Si cambias cualquiera, deberás probar la conexión de nuevo.</p>
      <Button className="mt-3" size="sm" loading={ocupado === "guardar"} disabled={!completo || !!ocupado} onClick={guardar}>Guardar llaves</Button>

      <div className="mt-4 rounded-lg bg-surface p-3 text-[12.5px] text-text-muted">
        <p className="font-semibold text-text">Tu URL de eventos (webhook)</p>
        <p className="mt-1">Pégala en tu panel de Wompi, en la sección de Desarrolladores, como URL de eventos. Así StylerNow se entera al instante cuando un cliente paga.</p>
        <div className="mt-2 flex items-center gap-2">
          <input readOnly value={estado.webhookUrl} className={caja} onFocus={(e) => e.currentTarget.select()} aria-label="URL de eventos de Wompi" />
          <Button size="sm" variant="secondary" onClick={copiar}>Copiar</Button>
        </div>
        <p className="mt-1">{estado.eventosVerificadosAt ? "✔ Recibimos un evento firmado de Wompi: el webhook está bien configurado." : "Aún no hemos recibido ningún evento de Wompi. Si no lo configuras, igual confirmamos el pago cuando el cliente vuelve a StylerNow."}</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={ocupado === "probar"} disabled={estado.estado === "NO_CONFIGURADO" || !!ocupado} onClick={() => correr("probar", probarConexionWompi, "Conexión verificada.")}>Probar conexión</Button>
        {estado.estado === "ACTIVA" ? (
          <Button size="sm" variant="secondary" loading={ocupado === "activar"} disabled={!!ocupado} onClick={() => correr("activar", () => activarWompi(false), "Pagos en línea desactivados.")}>Desactivar pagos en línea</Button>
        ) : (
          <Button size="sm" loading={ocupado === "activar"} disabled={estado.estado !== "VERIFICADA" || !!ocupado} onClick={() => correr("activar", () => activarWompi(true), "Pagos en línea activados.")}>Activar pagos en línea</Button>
        )}
        {estado.estado !== "NO_CONFIGURADO" ? (
          <Button size="sm" variant="secondary" disabled={!!ocupado} onClick={() => confirm("¿Eliminar tus llaves de Wompi? Los clientes dejarán de poder pagar en línea con Wompi.") && correr("eliminar", eliminarWompi, "Llaves eliminadas.")}>Eliminar llaves</Button>
        ) : null}
      </div>
      {mensaje ? <p role={mensaje.ok ? "status" : "alert"} className={`mt-2 text-[12.5px] ${mensaje.ok ? "text-text-muted" : "text-danger"}`}>{mensaje.texto}</p> : null}
    </Card>
  );
}
