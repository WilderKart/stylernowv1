"use client";

import {
  diaYMes,
  ErrorAviso,
  Fila,
  Filas,
  horaCorta,
  Pantalla,
  Pie,
  TicketCita,
  Top,
} from "@/app/lealtad/ui-cliente";
import { Status } from "@/components/brutal";
import { Button } from "@/components/ui/button";
import { CalendarCheck, Check, ChevronDown, CircleDollarSign, Clock, Info, Lock, ShieldCheck, Star, Store, Wallet } from "lucide-react";
import Image from "next/image";
import { formatCOP } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { confirmarSinAnticipo, iniciarPagoSena, type EstadoPagoDirectoCliente } from "./actions";
import { TemporizadorPago } from "@/components/pagos/temporizador-pago";
import { useT } from "@/lib/i18n/proveedor";
import estilos from "./pago.module.css";
import { PUNTOS_SOBRE_TU_PAGO } from "@/lib/pagos-directos/aviso";
import { PagoDirecto, SelectorModoPago, type MediosDirectosVista } from "./pago-directo";

export interface ResumenPago {
  reservaId: string;
  negocio: string;
  servicios: string;
  profesional: string;
  horaInicio: string;
  zonaHoraria: string;
  montoTotal: number;
  montoSena: number;
  expiraAt: string | null;
  politica: string[];
  anticipoOpcional?: boolean;
  /** La barbería tiene SU Wompi activo: se ofrece pago en línea (tarjeta, PSE, Nequi) junto al pago directo. Sin Wompi solo hay pago directo. */
  cobraEnLinea?: boolean;
  negocioId?: string;
  saldoPendiente?: number;
  directo?: MediosDirectosVista | null;
  /** Estado autoritativo del servidor (reloj y vencimiento de la base de datos) para el temporizador. */
  estadoPago?: EstadoPagoDirectoCliente | null;
  vapidPublica?: string | null;
}

/** Tarjeta plegable: llega siempre cerrada; el cliente la abre para leer y marcar su aceptación. */
function TarjetaPlegable({ icono, titulo, abierta, onAlternar, aceptada, pendiente, children }: {
  icono: ReactNode; titulo: string; abierta: boolean; onAlternar: () => void; aceptada: boolean; /** Falta aceptar tras un intento: destello en el borde. */ pendiente: boolean; children: ReactNode;
}) {
  return (
    <section className={`mx-4 mt-3 border-2 border-ink ${estilos.r16} ${pendiente ? estilos.destello : ""}`}>
      <button
        type="button"
        aria-expanded={abierta}
        onClick={onAlternar}
        className="flex h-auto min-h-0 w-full items-center gap-2 border-0 bg-transparent p-3 text-left text-[17px] leading-tight font-bold tracking-normal text-signal normal-case shadow-none"
      >
        <span className="flex-none" aria-hidden="true">{icono}</span>
        <span className="flex-1">{titulo}</span>
        {aceptada ? (
          <span className="flex flex-none items-center gap-0.5 text-[11px] font-bold text-[#16a34a]">
            <Check aria-hidden className="size-3.5" strokeWidth={3} />
            Aceptado
          </span>
        ) : null}
        <ChevronDown aria-hidden className={`size-6 flex-none transition-transform ${abierta ? "rotate-180" : ""}`} />
      </button>
      {abierta ? <div className="px-3 pb-3">{children}</div> : null}
    </section>
  );
}

export function PantallaPago({ resumen, volverA }: { resumen: ResumenPago; volverA: string }) {
  const router = useRouter();
  const t = useT();
  const [iniciando, setIniciando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acepta, setAcepta] = useState(false);
  const [aceptaInfo, setAceptaInfo] = useState(false);
  const [abiertaPol, setAbiertaPol] = useState(false);
  const [abiertaInfo, setAbiertaInfo] = useState(false);
  const [intento, setIntento] = useState(false);
  const zonaAceptar = useRef<HTMLDivElement>(null);
  const [pagaTodoDirecto, setPagaTodoDirecto] = useState(false);
  /** El pago manual llega plegado cuando hay pago en línea; si la barbería no tiene Wompi es la única vía y llega abierto. */
  const [abiertaManual, setAbiertaManual] = useState(!resumen.cobraEnLinea);
  /** Pago en línea: el servidor crea el cobro en la cuenta de la barbería y devuelve la URL del checkout de Wompi. */
  async function pagarEnLinea() {
    if (!acepta) return faltaAceptar();
    setIniciando(true);
    setError(null);
    const r = await iniciarPagoSena(resumen.reservaId, acepta, pagaTodoDirecto ? "TOTAL" : "ANTICIPO");
    if (!r.ok) {
      setIniciando(false);
      if (r.yaPagada) return router.replace(`/reserva/${resumen.reservaId}`);
      if (r.expirada) return router.refresh();
      return setError(r.mensaje);
    }
    window.location.href = r.url;
  }

  async function reservarSinAnticipo() {
    setIniciando(true);
    setError(null);
    const r = await confirmarSinAnticipo(resumen.reservaId);
    setIniciando(false);
    if (!r.ok) {
      if (r.expirada) return router.refresh();   // el servidor vuelve a evaluar la disponibilidad real
      return setError(r.mensaje);
    }
    router.replace(`/reserva/${resumen.reservaId}`);
  }

  /** Se llama si intentan reservar sin marcar los chulos: abre lo que falta, lo señala con destello y lleva la pantalla hasta allí. */
  function faltaAceptar() {
    setIntento(true);
    if (!acepta) setAbiertaPol(true);
    if (resumen.directo && !aceptaInfo) setAbiertaInfo(true);
    requestAnimationFrame(() => zonaAceptar.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const dm = diaYMes(resumen.horaInicio, resumen.zonaHoraria);
  const hora = horaCorta(resumen.horaInicio, resumen.zonaHoraria);
  // Si el cliente elige «Pagar todo» en el pago directo, el resumen refleja que no queda nada por pagar en el local.
  const aPagarAhora = pagaTodoDirecto ? resumen.montoTotal : resumen.montoSena;
  const saldoLocal = resumen.montoTotal - aPagarAhora;
  const faltaPol = !acepta;
  const faltaInfo = Boolean(resumen.directo) && !aceptaInfo;
  const avisoAceptar = faltaPol && faltaInfo
    ? "Antes de reservar, acepta la política de cancelación y la información de «Sobre tu pago»."
    : faltaPol
      ? "Antes de reservar, acepta la política de cancelación."
      : "Antes de reservar, acepta la información de «Sobre tu pago».";

  return (
    <Pantalla className="md:max-w-2xl lg:w-[min(96vw,2000px)] lg:max-w-none 2xl:max-w-none">
      <Top titulo={t("pago.top")} volverA={volverA} />
      <div className="lg:grid lg:grid-cols-[minmax(380px,2fr)_minmax(0,3fr)] lg:items-start lg:gap-[clamp(20px,2.2vw,48px)] lg:px-[clamp(8px,1.5vw,32px)]">
      <div className="min-w-0">
      <div className={`p-steps ${estilos.pasos}`} aria-label={t("pago.pasos")}>
        <span className="is-done">{t("pago.p1")}</span>
        <span className="is-done">{t("pago.p2")}</span>
        <span className="is-done">{t("pago.p3")}</span>
        <span className="is-on" aria-current="step">
          {t("pago.p4")}
        </span>
      </div>

      <div className={`px-4 py-3 ${estilos.ticket}`}>
        <TicketCita
          dia={dm.dia}
          mes={dm.mes}
          estado={
            <Status tone="warn" icon={<Clock aria-hidden className="size-3.5" />}>
              {t("estado.pendiente_pago")}
            </Status>
          }
          titulo={resumen.servicios}
          lineas={[`${resumen.profesional} · ${hora} · ${resumen.negocio}`]}
          pie={
            <>
              <span className="sn-label">Total del servicio</span>
              <span className="sn-fig text-[22px]">{formatCOP(resumen.montoTotal)}</span>
            </>
          }
        />
        {resumen.estadoPago ? (
          <div className="mt-3">
            <TemporizadorPago reservaId={resumen.reservaId} inicial={resumen.estadoPago} vapidPublica={resumen.vapidPublica ?? null} />
          </div>
        ) : null}
      </div>

      {/* El método se elige primero; el resumen de abajo (anticipo / en el local) cambia según la elección. */}
      {(resumen.directo || resumen.cobraEnLinea) && resumen.negocioId && resumen.montoTotal > resumen.montoSena ? (
        <SelectorModoPago
          modo={pagaTodoDirecto ? "TOTAL" : "ANTICIPO"}
          onChange={(m) => setPagaTodoDirecto(m === "TOTAL")}
          montoSena={resumen.montoSena}
          montoTotal={resumen.montoTotal}
        />
      ) : null}

      {/* Resumen compacto: lo que se paga ahora y lo que queda para el local, lado a lado. */}
      <div className="grid grid-cols-2 gap-2 px-4 pt-3 pb-3">
        <div className={`flex min-w-0 items-center gap-3 border-2 border-ink p-3 ${estilos.r16}`}>
          <Wallet aria-hidden className="size-7 flex-none sm:size-9" />
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-bold">{pagaTodoDirecto ? "Pagas ahora" : "Anticipo"}</p>
            <p className="m-0 font-mono text-[18px] leading-tight font-bold tabular-nums text-signal">{formatCOP(aPagarAhora)}</p>
          </div>
        </div>
        <div className={`flex min-w-0 items-center gap-3 border-2 border-ink p-3 ${estilos.r16}`}>
          <Store aria-hidden className="size-7 flex-none sm:size-9" />
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-bold">En el local</p>
            <p className="m-0 font-mono text-[18px] leading-tight font-bold tabular-nums">{formatCOP(saldoLocal)}</p>
          </div>
        </div>
      </div>
      <Filas>
        {(resumen.saldoPendiente ?? 0) > 0 ? (
          <Fila
            icono={<Wallet aria-hidden className="size-5" />}
            titulo="Saldo pendiente anterior"
            meta="De una cita anterior en este negocio. Se cobra en el local junto con tu servicio."
            derecha={<span className="sn-price">{formatCOP(resumen.saldoPendiente ?? 0)}</span>}
          />
        ) : null}
      </Filas>

      {/* Política y «Sobre tu pago»: dos tarjetas plegables, cerradas siempre; el chulo de cada una vive dentro. */}
      <div ref={zonaAceptar} className="scroll-mt-16">
        {intento && (faltaPol || faltaInfo) ? (
          <div className="px-4 pt-3">
            <ErrorAviso>{avisoAceptar}</ErrorAviso>
          </div>
        ) : null}

        <TarjetaPlegable
          icono={<ShieldCheck className="size-6" />}
          titulo={t("pago.sec_politica")}
          abierta={abiertaPol}
          onAlternar={() => setAbiertaPol((v) => !v)}
          aceptada={acepta}
          pendiente={intento && faltaPol}
        >
          <ul className={`m-0 flex list-none flex-col gap-1 border border-border bg-surface p-2.5 text-[13px] leading-snug ${estilos.r8}`}>
            {resumen.politica.map((linea) => (
              <li key={linea} className="flex items-start gap-2">
                <Check aria-hidden className="mt-0.5 size-4 flex-none text-signal" strokeWidth={3} />
                <span>{linea}</span>
              </li>
            ))}
          </ul>
          <label className="mt-3 flex cursor-pointer items-start gap-3 border-t border-border pt-3 text-[13px]">
            <input type="checkbox" className={`mt-0.5 size-5 shrink-0 accent-current ${estilos.r8}`} checked={acepta} onChange={(e) => setAcepta(e.target.checked)} />
            <span>{t("pago.acepto_politica")}</span>
          </label>
        </TarjetaPlegable>

        {resumen.directo ? (
          <TarjetaPlegable
            icono={<Info className="size-6" />}
            titulo="Sobre tu pago"
            abierta={abiertaInfo}
            onAlternar={() => setAbiertaInfo((v) => !v)}
            aceptada={aceptaInfo}
            pendiente={intento && faltaInfo}
          >
            <ul className="m-0 flex list-none flex-col gap-1.5 font-sans text-[12.5px] leading-snug normal-case">
              {PUNTOS_SOBRE_TU_PAGO.map((p) => (
                <li key={p} className="flex items-start gap-2">
                  <Check aria-hidden className="mt-0.5 size-4 flex-none text-signal" strokeWidth={3} />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
            <label className="mt-3 flex cursor-pointer items-start gap-3 border-t border-border pt-3 text-[13px]">
              <input type="checkbox" className={`mt-0.5 size-5 shrink-0 accent-current ${estilos.r8}`} checked={aceptaInfo} onChange={(e) => setAceptaInfo(e.target.checked)} />
              <span>Leí y acepto: el dinero va directo al negocio y cualquier devolución la gestiono con él.</span>
            </label>
          </TarjetaPlegable>
        ) : null}
      </div>

      </div>

      {/* Columna derecha en escritorio: pago en línea (recomendado) y, plegado, el pago manual. */}
      <div className="min-w-0 pt-3 lg:pt-4">
        {resumen.cobraEnLinea ? (
          <>
            <section className={`mx-4 border-2 border-signal/60 bg-bg p-4 lg:mx-0 lg:p-5 ${estilos.r16}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-signal px-2.5 py-1 text-[11px] font-bold tracking-wide text-paper uppercase">
                  <Star aria-hidden className="size-3" fill="currentColor" />
                  Recomendado
                </span>
                <span className="inline-flex items-center gap-1 text-[12px] text-text-muted">
                  <Lock aria-hidden className="size-3.5" />
                  Pago seguro
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <h2 className="m-0 text-[22px] leading-tight font-bold normal-case">Pagar en línea</h2>
                  <p className="m-0 mt-0.5 font-sans text-[13px] text-text-muted normal-case">Confirmación inmediata con tarjeta, PSE o Nequi.</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Medios aceptados: Visa, Mastercard, PSE y Nequi">
                    {["VISA", "Mastercard", "PSE"].map((m) => (
                      <span key={m} className={`inline-flex h-9 items-center border border-border bg-white px-3 text-[13px] font-extrabold text-ink ${estilos.r8}`}>{m}</span>
                    ))}
                    <span className={`inline-flex h-9 items-center border border-border bg-white px-2 ${estilos.r8}`}>
                      <Image src="/pagos/nequi.webp" alt="Nequi" width={24} height={24} className="size-6" />
                    </span>
                  </div>
                </div>
                <Button size="lg" className="w-full lg:w-auto" loading={iniciando} disabled={iniciando} onClick={pagarEnLinea}>
                  Pagar {formatCOP(aPagarAhora)} →
                </Button>
              </div>
              <p className="m-0 mt-3 font-sans text-[12px] leading-snug text-text-muted normal-case">
                El pago llega directo a la cuenta del negocio con Wompi; StylerNow no lo retiene.
              </p>
            </section>

            <ul className="m-0 mx-4 mt-3 hidden list-none grid-cols-3 gap-3 border border-border p-3 lg:mx-0 lg:grid">
              {[
                { i: <ShieldCheck aria-hidden className="size-6" />, t: "Reserva protegida", d: "Tu cupo queda asegurado al instante" },
                { i: <Clock aria-hidden className="size-6" />, t: "Sin filas ni esperas", d: "Llega directo a la hora de tu cita" },
                { i: <Lock aria-hidden className="size-6" />, t: "Pagos encriptados", d: "Tus datos financieros están 100% seguros" },
              ].map((b) => (
                <li key={b.t} className="flex items-start gap-2">
                  <span className="flex-none text-signal">{b.i}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-bold">{b.t}</span>
                    <span className="block font-sans text-[11.5px] leading-snug text-text-muted normal-case">{b.d}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {resumen.directo && resumen.negocioId ? (
          <>
            {resumen.cobraEnLinea ? (
              <div className="mx-4 my-4 flex items-center gap-3 lg:mx-0" role="separator">
                <span className="h-px flex-1 bg-border" />
                <span className="text-[13px] font-bold text-text-muted">ó Prefieres otro método de pago</span>
                <span className="h-px flex-1 bg-border" />
              </div>
            ) : null}
            <section className={`mx-4 border-2 border-ink lg:mx-0 ${estilos.r16}`}>
              <button
                type="button"
                aria-expanded={abiertaManual}
                aria-controls="pago-manual"
                onClick={() => setAbiertaManual((v) => !v)}
                className="flex h-auto min-h-0 w-full items-center gap-3 border-0 bg-transparent p-4 text-left leading-tight tracking-normal normal-case shadow-none"
              >
                <CircleDollarSign aria-hidden className="size-9 flex-none text-signal" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[18px] font-bold text-text">Pago manual (transferencia u otros medios)</span>
                  <span className="mt-0.5 block font-sans text-[12.5px] font-normal text-text-muted">
                    Si prefieres pagar por transferencia, Nequi, Daviplata o con otro medio, realiza el pago y sube tu comprobante.
                  </span>
                </span>
                <ChevronDown aria-hidden className={`size-6 flex-none transition-transform ${abiertaManual ? "rotate-180" : ""}`} />
              </button>
            </section>
            {/* Montado siempre (solo oculto) para no perder el comprobante ni lo digitado al plegar. */}
            <div id="pago-manual" hidden={!abiertaManual} className="lg:-mx-4">
              <PagoDirecto reservaId={resumen.reservaId} negocioId={resumen.negocioId} montoSena={resumen.montoSena} montoTotal={resumen.montoTotal} medios={resumen.directo} acepta={acepta} aceptaInfo={aceptaInfo} pagaTodo={pagaTodoDirecto} onFaltaAceptar={faltaAceptar} />
            </div>
            {!abiertaManual ? (
              <div style={{ containerType: "inline-size" }} className={`relative mx-4 mt-4 hidden overflow-hidden lg:mx-0 lg:block ${estilos.r16}`}>
                <Image src="/images/reserva-banner.webp" alt="" width={2172} height={724} sizes="(min-width: 1024px) 58vw, 0px" className="h-auto w-full" />
                {/* El texto se queda sobre la zona oscura de la foto (≈ 36 % izquierdo) y escala con el ancho del banner. */}
                <div className="absolute inset-y-0 left-0 flex w-[38%] flex-col justify-center gap-[1.2cqw] pl-[5cqw]">
                  <CalendarCheck aria-hidden className="text-signal" style={{ width: "4cqw", height: "4cqw" }} strokeWidth={1.8} />
                  <p className="m-0 font-sans leading-[1.05] font-extrabold tracking-tight text-white normal-case" style={{ fontSize: "clamp(15px, 3.6cqw, 44px)" }}>
                    Reserva tu servicio <span className="text-signal">desde donde estés</span>
                  </p>
                  <p className="m-0 font-sans leading-snug text-white/85 normal-case" style={{ fontSize: "clamp(10px, 1.5cqw, 17px)" }}>
                    Asegura tu cita en tu barbería favorita, rápido, fácil y sin complicaciones.
                  </p>
                  <span className="h-[3px] w-[7cqw] rounded-full bg-signal" />
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {error ? (
          <div className="px-4 pt-4 lg:px-0">
            <ErrorAviso>{error}</ErrorAviso>
          </div>
        ) : null}
      </div>
      </div>

      <div className="flex-1" />
      {/* Un solo botón de pago, deshabilitado tras el primer tap (05-API/01_Standards.md). */}
      <Pie>
        {resumen.anticipoOpcional ? (
          <Button variant="secondary" size="lg" className="mt-2 w-full" disabled={iniciando} onClick={reservarSinAnticipo}>
            {t("pago.sin_anticipo")}
          </Button>
        ) : null}
      </Pie>
    </Pantalla>
  );
}
