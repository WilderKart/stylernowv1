"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { confirmar } from "@/components/ui/confirmar";
import { comprimirADataUrl } from "@/lib/imagen/comprimir";
import { formatCOP } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { AlertaNuevosPagos, PreferenciasAlertasPagos } from "@/components/pagos/alertas-pagos";
import { CuentaRegresiva } from "@/components/pagos/cuenta-regresiva";
import { ActualizarEnVivo } from "@/components/panel/actualizar-en-vivo";
import { ETIQUETA_MEDIO, TIPOS_CUENTA, TIPOS_LLAVE, type TipoMedio } from "@/lib/pagos-directos/medios";
import {
  alternarMedio, anularCitaPorPago, eliminarMedio, guardarMedio, guardarPlazoVerificacion, marcarPagoNoRecibido, resolverExcepcionMonto, soltarRevisionPago, subirQrPago, tomarRevisionPago, verificarPago,
  type MedioListado, type MediosPago, type PagoPorRevisar,
} from "./actions";

const CAMPO = "h-10 w-full border-2 border-border bg-bg px-3 text-[14px] text-text outline-none focus:border-accent";

function fechaHora(iso: string) {
  return new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function TarjetaPago({ pago, alCambiar }: { pago: PagoPorRevisar; alCambiar: () => void }) {
  const [modo, setModo] = useState<null | "anular" | "no_recibido" | "resolver_monto">(null);
  const [montoRecibido, setMontoRecibido] = useState(String(pago.montoReportado));
  const [revision, setRevision] = useState(pago.revision);
  const [motivo, setMotivo] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const completada = pago.estadoReserva === "COMPLETADA";
  const confirmada = pago.estadoReserva === "CONFIRMADA";

  // «Estoy revisando este pago»: asignación informativa de 5 min que se renueva sola mientras la tengo; no confirma nada.
  const mia = revision?.mia === true;
  useEffect(() => {
    if (!mia) return;
    const t = setInterval(() => { void tomarRevisionPago(pago.id).then((r) => { if (r.ok) setRevision({ nombre: r.data.nombre, expiraMs: r.data.expiraMs, mia: true }); else setRevision(null); }); }, 60_000);
    return () => clearInterval(t);
  }, [mia, pago.id]);

  function tomar() {
    setMensaje(null);
    iniciar(async () => {
      const r = await tomarRevisionPago(pago.id);
      if (!r.ok) return setMensaje(r.error);
      setRevision({ nombre: r.data.nombre, expiraMs: r.data.expiraMs, mia: true });
    });
  }
  function soltar() {
    iniciar(async () => {
      await soltarRevisionPago(pago.id);
      setRevision(null);
    });
  }

  function resolverMonto() {
    setMensaje(null);
    const valor = Number(montoRecibido.replace(/D/g, ""));
    if (!valor) return setMensaje("Escribe el monto que realmente recibiste.");
    if (motivo.trim().length < 10) return setMensaje("Escribe un motivo de al menos 10 caracteres.");
    iniciar(async () => {
      if (!(await confirmar(`Vas a confirmar la reserva con un monto recibido de ${formatCOP(valor)} (esperado ${formatCOP(pago.montoEsperado)}). Quedará registrado quién, cuándo y por qué. ¿Continuar?`, { titulo: "Resolver diferencia de monto", confirmar: "Sí, confirmar" }))) return;
      const r = await resolverExcepcionMonto(pago.id, valor, motivo);
      if (!r.ok) return setMensaje(r.error);
      alCambiar();
    });
  }

  function verificar() {
    setMensaje(null);
    iniciar(async () => {
      const r = await verificarPago(pago.id);
      if (!r.ok) return setMensaje(r.error);
      alCambiar();
    });
  }

  function ejecutarConMotivo() {
    setMensaje(null);
    if (motivo.trim().length < 10) return setMensaje("Escribe un motivo de al menos 10 caracteres.");
    iniciar(async () => {
      const texto =
        modo === "anular"
          ? "Vas a CANCELAR la cita por pago no verificado. El cliente será notificado y el cupo queda libre. ¿Continuar?"
          : "Vas a marcar el pago como NO RECIBIDO. El monto se sumará al saldo pendiente del cliente en tu negocio. ¿Continuar?";
      if (!(await confirmar(texto, { titulo: modo === "anular" ? "Anular cita" : "Marcar no recibido", confirmar: "Sí, continuar" }))) return;
      const r = modo === "anular" ? await anularCitaPorPago(pago.reservaId, motivo) : await marcarPagoNoRecibido(pago.id, motivo);
      if (!r.ok) return setMensaje(r.error);
      alCambiar();
    });
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-[15px] font-bold">{pago.clienteNombre}</p>
          <p className="sn-meta">
            Cita: {fechaHora(pago.horaInicio)} · {completada ? "Ya completada" : confirmada ? "Confirmada" : pago.estadoReserva === "PENDIENTE_PAGO" ? "Esperando tu verificación" : pago.estadoReserva}
          </p>
        </div>
        <div className="text-right">
          <p className="sn-price">{formatCOP(pago.montoReportado)}</p>
          <p className="sn-meta">{pago.tipoPago === "TOTAL" ? "Pago total" : pago.tipoPago === "ANTICIPO" ? "Anticipo" : "Pago"}{pago.sedeNombre ? ` · ${pago.sedeNombre}` : ""}</p>
          <p className="sn-meta">
            Esperado: {formatCOP(pago.montoEsperado)}
            {pago.referencia ? ` · ${pago.referencia}` : ""}
          </p>
        </div>
      </div>
      <p className="sn-meta">
        {pago.medio ? <>Pagó con: <b>{pago.medio}</b></> : "Medio no indicado"}
        {pago.referenciaTransaccion ? <> · Referencia: <b>{pago.referenciaTransaccion}</b></> : null}
        {pago.venceEn ? <> · Verifícalo antes de las <b>{new Date(pago.venceEn).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" })}</b> o la cita se cancela y el horario se libera</> : null}
      </p>
      {pago.venceEn && pago.estadoReserva === "PENDIENTE_PAGO" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-ink bg-surface p-3">
          <span className="text-[12.5px] font-bold">Tiempo para verificar</span>
          <CuentaRegresiva expiraMs={new Date(pago.venceEn).getTime()} ahoraServidorMs={pago.ahoraServidorMs} variante="barberia" compacta />
        </div>
      ) : null}
      {revision ? (
        <p role="status" className="border-l-4 border-accent bg-accent-soft px-3 py-1.5 text-[12.5px]">
          {revision.mia ? "Estás revisando este pago." : `${revision.nombre} está revisando este pago.`} Es solo un aviso para no duplicar el trabajo; la confirmación final la sigue haciendo el sistema una sola vez.
        </p>
      ) : null}
      <p className="border-l-4 border-accent bg-accent-soft px-3 py-1.5 text-[12.5px]">
        Un comprobante cargado <b>no equivale</b> a dinero recibido. Confirma en tu cuenta que el dinero llegó antes de verificar.
      </p>
      {pago.requiereRevisionMonto ? (
        <p role="status" className="border-l-4 border-danger bg-danger-soft px-3 py-1.5 text-[12.5px]">
          <b>Requiere revisión de monto.</b> El cliente informó {formatCOP(pago.montoReportado)} y se esperaba {formatCOP(pago.montoEsperado)}.{" "}
          {pago.puedeResolverMonto ? "Compáralo con tu extracto y usa «Resolver diferencia» para registrar lo que realmente recibiste." : "Solo el propietario puede resolver esta diferencia; tú no puedes confirmarla."}
        </p>
      ) : null}
      {!pago.comprobanteVerificadoServidor ? (
        <p className="border-l-4 border-danger bg-danger-soft px-3 py-1.5 text-[12.5px]">
          StylerNow no pudo comprobar que este archivo sea el que el cliente declaró. Revísalo con más cuidado contra tu extracto antes de verificar.
        </p>
      ) : null}
      {pago.comprobanteUrl && pago.comprobanteEsPdf ? (
        <a href={pago.comprobanteUrl} target="_blank" rel="noopener noreferrer" className="font-bold underline">Abrir comprobante (PDF)</a>
      ) : pago.comprobanteUrl ? (
        <a href={pago.comprobanteUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir comprobante en grande">
          {/* eslint-disable-next-line @next/next/no-img-element -- comprobante privado con URL firmada temporal */}
          <img src={pago.comprobanteUrl} alt={`Comprobante de ${pago.clienteNombre}`} className="max-h-[28rem] w-full border-2 border-border object-contain" />
        </a>
      ) : (
        <p className="text-[13px] text-text-muted">No pudimos cargar la imagen del comprobante.</p>
      )}

      {modo ? (
        <div className="flex flex-col gap-2">
          <label className="text-[13px] font-semibold" htmlFor={`motivo-${pago.id}`}>
            {modo === "anular" ? "¿Por qué anulas la cita? (obligatorio)" : modo === "resolver_monto" ? "Motivo de la diferencia (obligatorio, queda registrado)" : "¿Por qué marcas el pago como no recibido? (obligatorio)"}
          </label>
          {modo === "resolver_monto" ? (
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Monto que realmente recibiste (COP)
              <input className={CAMPO} inputMode="numeric" value={montoRecibido} onChange={(e) => setMontoRecibido(e.target.value.replace(/D/g, ""))} />
              <span className="text-[12px] font-normal text-text-muted">Esperado {formatCOP(pago.montoEsperado)} · informado {formatCOP(pago.montoReportado)}. No puede ser menor al anticipo.</span>
            </label>
          ) : null}
          <textarea
            id={`motivo-${pago.id}`}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            maxLength={300}
            className="w-full border-2 border-border bg-bg p-3 text-[14px] text-text outline-none focus:border-accent"
            placeholder="Ej.: el dinero no aparece en mi cuenta de Nequi"
          />
          <div className="flex gap-2">
            <Button variant="secondary" disabled={pendiente} onClick={() => { setModo(null); setMotivo(""); setMensaje(null); }}>
              Cancelar
            </Button>
            <Button loading={pendiente} disabled={pendiente} onClick={modo === "resolver_monto" ? resolverMonto : ejecutarConMotivo}>
              {modo === "anular" ? "Anular cita" : modo === "resolver_monto" ? "Confirmar con este monto" : "Marcar no recibido"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {pago.estadoReserva === "PENDIENTE_PAGO" ? (
            mia
              ? <Button variant="secondary" disabled={pendiente} onClick={soltar}>Dejar de revisar</Button>
              : <Button variant="secondary" disabled={pendiente} onClick={tomar}>Estoy revisando este pago</Button>
          ) : null}
          {pago.requiereRevisionMonto ? (
            pago.puedeResolverMonto ? <Button loading={pendiente} disabled={pendiente} onClick={() => setModo("resolver_monto")}>Resolver diferencia</Button> : null
          ) : (
            <Button loading={pendiente} disabled={pendiente} onClick={verificar}>Verificar (llegó el dinero)</Button>
          )}
          {confirmada ? <Button variant="secondary" disabled={pendiente} onClick={() => setModo("anular")}>Anular cita</Button> : null}
          {completada ? <Button variant="secondary" disabled={pendiente} onClick={() => setModo("no_recibido")}>Marcar no recibido</Button> : null}
        </div>
      )}
      {mensaje ? <p role="alert" className="text-[13px] font-semibold text-danger">{mensaje}</p> : null}
    </Card>
  );
}

const TIPOS_CREABLES: TipoMedio[] = ["NEQUI", "DAVIPLATA", "LLAVE", "CUENTA_BANCARIA", "LINK"];

function FormMedio({ tipo, medio, alTerminar }: { tipo: TipoMedio; medio?: MedioListado; alTerminar: () => void }) {
  const [f, setF] = useState({ titular: medio?.titular ?? "", valor: "", llaveTipo: (medio?.llaveTipo ?? "CELULAR") as string, entidad: medio?.entidad ?? "", cuentaTipo: (medio?.cuentaTipo ?? "AHORROS") as string, instrucciones: medio?.instrucciones ?? "", activo: medio?.activo ?? true });
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const set = (k: string, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  const etiquetaValor = tipo === "CUENTA_BANCARIA" ? "Número de cuenta" : tipo === "LINK" ? "Enlace de pago (https://…)" : tipo === "LLAVE" ? "Llave" : `Número de ${ETIQUETA_MEDIO[tipo]}`;

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    iniciar(async () => {
      const r = await guardarMedio({
        id: medio?.id, tipo, activo: f.activo, titular: f.titular, valor: f.valor, instrucciones: f.instrucciones,
        llaveTipo: tipo === "LLAVE" ? (f.llaveTipo as (typeof TIPOS_LLAVE)[number]) : undefined,
        entidad: tipo === "CUENTA_BANCARIA" ? f.entidad : undefined,
        cuentaTipo: tipo === "CUENTA_BANCARIA" ? (f.cuentaTipo as (typeof TIPOS_CUENTA)[number]) : undefined,
      });
      if (!r.ok) return setError(r.error);
      alTerminar();
    });
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3 border-2 border-border p-4">
      <p className="text-[14px] font-bold">{medio ? `Editar ${ETIQUETA_MEDIO[tipo]}` : `Agregar ${ETIQUETA_MEDIO[tipo]}`}</p>
      {tipo === "LLAVE" ? (
        <label className="flex flex-col gap-1 text-[13px] font-semibold">
          Tipo de llave
          <select className={CAMPO} value={f.llaveTipo} onChange={(e) => set("llaveTipo", e.target.value)} disabled={Boolean(medio)}>
            <option value="CELULAR">Celular</option><option value="CORREO">Correo</option><option value="DOCUMENTO">Documento</option><option value="ALFANUMERICA">Alfanumérica</option>
          </select>
        </label>
      ) : null}
      {tipo === "CUENTA_BANCARIA" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[13px] font-semibold">Banco o entidad
            <input className={CAMPO} value={f.entidad} maxLength={60} onChange={(e) => set("entidad", e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">Tipo de cuenta
            <select className={CAMPO} value={f.cuentaTipo} onChange={(e) => set("cuentaTipo", e.target.value)}>
              <option value="AHORROS">Ahorros</option><option value="CORRIENTE">Corriente</option>
            </select>
          </label>
        </div>
      ) : null}
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        {etiquetaValor}
        <input className={CAMPO} value={f.valor} onChange={(e) => set("valor", e.target.value)} autoComplete="off" inputMode={tipo === "LINK" ? "url" : tipo === "LLAVE" && f.llaveTipo !== "CELULAR" ? "text" : "numeric"}
          placeholder={medio ? `Actual: ${medio.mascara} — escribe uno nuevo solo si quieres cambiarlo` : undefined} />
        <span className="sn-meta font-normal">Se guarda cifrado. Nunca escribas contraseñas, PIN ni códigos de verificación.</span>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Nombre del titular {tipo === "CUENTA_BANCARIA" ? "" : "(opcional)"}
        <input className={CAMPO} value={f.titular} maxLength={80} onChange={(e) => set("titular", e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Instrucciones para el cliente (opcional)
        <textarea className="w-full border-2 border-border bg-bg p-3 text-[14px] text-text outline-none focus:border-accent" rows={2} maxLength={500} value={f.instrucciones} onChange={(e) => set("instrucciones", e.target.value)} />
      </label>
      <label className="flex cursor-pointer items-center gap-3 text-[14px] font-semibold">
        <input type="checkbox" className="size-5" checked={f.activo} onChange={(e) => set("activo", e.target.checked)} /> Visible para mis clientes
      </label>
      {error ? <p role="alert" className="text-[13px] font-semibold text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={pendiente} onClick={alTerminar}>Cancelar</Button>
        <Button type="submit" loading={pendiente} disabled={pendiente}>Guardar</Button>
      </div>
    </form>
  );
}

function GestorMedios({ medios }: { medios: MediosPago }) {
  const router = useRouter();
  const [editando, setEditando] = useState<{ tipo: TipoMedio; medio?: MedioListado } | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [plazo, setPlazo] = useState(medios.plazoVerificacionMin);
  const [pendiente, iniciar] = useTransition();
  const qr = medios.medios.find((m) => m.tipo === "QR");
  const sinNequi = !medios.medios.some((m) => m.tipo === "NEQUI");
  const sinDaviplata = !medios.medios.some((m) => m.tipo === "DAVIPLATA");
  const disponibles = TIPOS_CREABLES.filter((t) => (t === "NEQUI" ? sinNequi : t === "DAVIPLATA" ? sinDaviplata : true));

  function terminar() {
    setEditando(null);
    router.refresh();
  }
  function alternar(m: MedioListado) {
    iniciar(async () => {
      const r = await alternarMedio(m.id, !m.activo);
      if (!r.ok) return setMensaje({ tipo: "error", texto: r.error });
      router.refresh();
    });
  }
  function quitar(m: MedioListado) {
    iniciar(async () => {
      if (!(await confirmar(`¿Eliminar «${ETIQUETA_MEDIO[m.tipo]} ${m.mascara}»? Los pagos ya registrados no cambian.`, { confirmar: "Eliminar" }))) return;
      const r = await eliminarMedio(m.id);
      if (!r.ok) return setMensaje({ tipo: "error", texto: r.error });
      router.refresh();
    });
  }
  async function elegirQr(archivo: File | undefined) {
    if (!archivo) return;
    setMensaje(null);
    const c = await comprimirADataUrl(archivo, "media");
    if (!c.ok) return setMensaje({ tipo: "error", texto: c.error });
    iniciar(async () => {
      const r = await subirQrPago(c.data);
      if (!r.ok) return setMensaje({ tipo: "error", texto: r.error });
      setMensaje({ tipo: "ok", texto: "QR guardado. Actívalo para que lo vean tus clientes." });
      router.refresh();
    });
  }
  function guardarPlazo() {
    iniciar(async () => {
      const r = await guardarPlazoVerificacion(plazo);
      setMensaje(r.ok ? { tipo: "ok", texto: "Plazo guardado." } : { tipo: "error", texto: r.error });
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="sn-meta">
        Tus clientes te pagan directo a estas cuentas y suben el comprobante. El turno queda apartado 10 minutos mientras pagan; después tú verificas el dinero
        aquí. StylerNow no custodia ni valida transferencias. Los datos se guardan cifrados y en esta pantalla solo se ven enmascarados.
      </p>
      {medios.medios.length === 0 ? <p className="border-2 border-dashed border-border p-5 text-center text-[13px] text-text-muted">Aún no tienes medios de pago.</p> : null}
      <ul className="flex flex-col gap-2">
        {medios.medios.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 border-2 border-border p-3">
            <div className="min-w-0">
              <p className="text-[14px] font-bold">{ETIQUETA_MEDIO[m.tipo]} <span className="font-mono font-normal">{m.mascara}</span></p>
              <p className="sn-meta">{m.titular ?? "Sin titular"} · {m.activo ? "Visible para clientes" : "Oculto"}</p>
              {m.tipo === "QR" && m.qrUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- QR privado con URL firmada temporal
                <img src={m.qrUrl} alt="Tu código QR de pago" className="mt-2 size-28 border-2 border-border object-contain" />
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={pendiente} onClick={() => alternar(m)}>{m.activo ? "Ocultar" : "Activar"}</Button>
              {m.tipo !== "QR" ? <Button variant="secondary" disabled={pendiente} onClick={() => setEditando({ tipo: m.tipo, medio: m })}>Editar</Button> : null}
              <Button variant="secondary" disabled={pendiente} onClick={() => quitar(m)}>Eliminar</Button>
            </div>
          </li>
        ))}
      </ul>
      {editando ? <FormMedio key={editando.medio?.id ?? editando.tipo} tipo={editando.tipo} medio={editando.medio} alTerminar={terminar} /> : (
        <div className="flex flex-wrap gap-2">
          {disponibles.map((t) => <Button key={t} variant="secondary" onClick={() => setEditando({ tipo: t })}>+ {ETIQUETA_MEDIO[t]}</Button>)}
          <label className="inline-flex cursor-pointer items-center border-2 border-border px-3 py-2 font-mono text-[11px] font-bold uppercase hover:bg-text hover:text-bg">
            {qr ? "Cambiar QR" : "+ Código QR"}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={pendiente}
              onChange={(e) => { void elegirQr(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </div>
      )}
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Plazo para verificar un comprobante
        <select className={CAMPO} value={String(plazo)} onChange={(e) => setPlazo(Number(e.target.value))}>
          {[15, 30, 60, 120, 240, 480, 720, 1440].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutos` : m === 60 ? "1 hora" : `${m / 60} horas`}</option>)}
        </select>
        <span className="sn-meta font-normal">Si no lo verificas a tiempo, la cita se cancela y el horario se libera. Nunca pasa de la hora de la cita.</span>
      </label>
      <div><Button variant="secondary" disabled={pendiente || plazo === medios.plazoVerificacionMin} onClick={guardarPlazo}>Guardar plazo</Button></div>
      {mensaje ? <p role={mensaje.tipo === "error" ? "alert" : "status"} className={`text-[13px] font-semibold ${mensaje.tipo === "error" ? "text-danger" : "text-text"}`}>{mensaje.texto}</p> : null}
    </div>
  );
}

export function VistaPagos({ medios, errorMedios, pagos, errorPagos, puedeConfigurar, userId, negocioId }: {
  medios: MediosPago | null; errorMedios: string | null; pagos: PagoPorRevisar[]; errorPagos: string | null; puedeConfigurar: boolean; userId: string; negocioId: string;
}) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-10">
      <ActualizarEnVivo negocioId={negocioId} />
      <section className="flex flex-col gap-4" aria-labelledby="titulo-revisar">
        <header>
          <h1 id="titulo-revisar" className="section">Pagos por revisar ({pagos.length})</h1>
          <p className="sn-meta mt-1">
            Las citas ya están agendadas. Verifica que el dinero llegó a tu cuenta; si no, anula la cita (antes de que ocurra) o márcalo como no recibido
            (después): el monto queda como saldo pendiente del cliente solo en tu negocio.
          </p>
        </header>
        {errorPagos ? <p role="alert" className="text-danger">{errorPagos}</p> : null}
        <AlertaNuevosPagos userId={userId} idsPagos={pagos.map((p) => p.id)} />
        <PreferenciasAlertasPagos userId={userId} />
        {pagos.length === 0 && !errorPagos ? (
          <p className="border-2 border-dashed border-border p-6 text-center text-[13px] text-text-muted">No tienes pagos pendientes de revisar.</p>
        ) : null}
        {pagos.map((p) => (
          <TarjetaPago key={p.id} pago={p} alCambiar={() => router.refresh()} />
        ))}
      </section>

      {puedeConfigurar ? (
        <section className="flex flex-col gap-4" aria-labelledby="titulo-medios">
          <h2 id="titulo-medios" className="section">Medios de pago</h2>
          {errorMedios ? <p role="alert" className="text-danger">{errorMedios}</p> : null}
          {medios ? <GestorMedios medios={medios} /> : null}
        </section>
      ) : null}
    </div>
  );
}
