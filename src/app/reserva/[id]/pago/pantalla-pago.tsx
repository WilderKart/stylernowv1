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
import { Check, ChevronDown, Clock, Info, ShieldCheck, Store, Wallet } from "lucide-react";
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
  /** La barbería conectó SU cuenta de Mercado Pago: se ofrece pago en línea (tarjeta, PSE) junto al pago directo. */
  cobraConMercadoPago?: boolean;
  /** Pasarela de la propia barbería con la que se paga en línea (Wompi tiene prioridad). */
  proveedorEnLinea?: "WOMPI" | "MERCADOPAGO" | null;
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
  /** Pago en línea: el servidor crea el cobro en la cuenta de la barbería y devuelve la URL de Mercado Pago. */
  async function pagarEnLinea() {
    if (!acepta) return faltaAceptar();
    setIniciando(true);
    setError(null);
    const r = await iniciarPagoSena(resumen.reservaId, acepta);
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
    <Pantalla>
      <Top titulo={t("pago.top")} volverA={volverA} />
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
      {resumen.directo && resumen.negocioId && resumen.montoTotal > resumen.montoSena ? (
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

      {resumen.directo && resumen.negocioId ? (
        <PagoDirecto reservaId={resumen.reservaId} negocioId={resumen.negocioId} montoSena={resumen.montoSena} montoTotal={resumen.montoTotal} medios={resumen.directo} acepta={acepta} aceptaInfo={aceptaInfo} pagaTodo={pagaTodoDirecto} onFaltaAceptar={faltaAceptar} />
      ) : null}

      {resumen.cobraConMercadoPago ? (
        <div className="px-4 pt-4">
          <Filas>
            <Fila
              icono={<ShieldCheck aria-hidden className="size-5" />}
              titulo="Paga en línea"
              meta={`${resumen.proveedorEnLinea === "WOMPI" ? "Tarjeta, PSE o Nequi con Wompi" : "Tarjeta o PSE con Mercado Pago"}. El pago llega directo a la cuenta del negocio; StylerNow no lo retiene.`}
              derecha={<span className="sn-price">{formatCOP(resumen.montoSena)}</span>}
            />
          </Filas>
          <Button size="lg" className="mt-2 w-full" loading={iniciando} disabled={iniciando} onClick={pagarEnLinea}>
            Pagar {formatCOP(resumen.montoSena)} en línea
          </Button>
        </div>
      ) : null}

      {error ? (
        <div className="px-4 pt-4">
          <ErrorAviso>{error}</ErrorAviso>
        </div>
      ) : null}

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
