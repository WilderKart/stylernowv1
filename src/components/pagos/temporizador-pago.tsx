"use client";

import { consultarEstadoPagoDirecto, type EstadoPagoDirectoCliente } from "@/app/reserva/[id]/pago/actions";
import { claveAplicacion, registrar } from "@/components/notificaciones/activar-avisos";
import {
  DURACION_PAGO_SEG, desfaseReloj, formatoMMSS, nivelTemporizador, puedeConsultar, restanteMs, segundosParaMostrar,
  type NivelTemporizador,
} from "@/lib/pagos-directos/temporizador";
import { BellRing, Clock3, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import estilos from "./temporizador-pago.module.css";

const MIN_ENTRE_CONSULTAS_MS = 3_000;
const REFRESCO_PERIODICO_MS = 45_000;
const REINTENTO_VENCIDO_MS = 5_000;

/** Un dígito con efecto de número rotativo. Con «reducir movimiento» el CSS suprime la animación y solo cambia el número. */
function Digito({ valor }: { valor: string }) {
  const [actual, setActual] = useState(valor);
  const [anterior, setAnterior] = useState(valor);
  const [animando, setAnimando] = useState(false);
  if (valor !== actual) {
    setAnterior(actual);
    setActual(valor);
    setAnimando(true);
  }
  useEffect(() => {
    if (!animando) return;
    const t = setTimeout(() => {
      setAnimando(false);
      setAnterior(actual);
    }, 850);
    return () => clearTimeout(t);
  }, [animando, actual]);

  return (
    <span className={estilos.celda} aria-hidden="true">
      <span className={`${estilos.mitad} ${estilos.sup}`}><span>{actual}</span></span>
      <span className={`${estilos.mitad} ${estilos.inf}`}><span>{animando ? anterior : actual}</span></span>
      {animando ? (
        <>
          <span className={`${estilos.mitad} ${estilos.sup} ${estilos.aleta}`}><span>{anterior}</span></span>
          <span className={`${estilos.mitad} ${estilos.inf} ${estilos.aletaInf}`}><span>{actual}</span></span>
        </>
      ) : null}
      <span className={estilos.corte} />
    </span>
  );
}

function RelojFlip({ texto, acento }: { texto: string; acento: string }) {
  const [m, s] = texto.split(":");
  return (
    <span className={estilos.reloj} style={{ ["--sn-reloj-acento" as string]: acento }}>
      <span className={estilos.grupo}><Digito valor={m[0]} /><Digito valor={m[1]} /></span>
      <span className={estilos.sep} aria-hidden="true">:</span>
      <span className={estilos.grupo}><Digito valor={s[0]} /><Digito valor={s[1]} /></span>
    </span>
  );
}

const TEXTO_NIVEL: Record<Exclude<NivelTemporizador, "vencido">, { acento: string; etiqueta: string }> = {
  normal: { acento: "#ff7a1a", etiqueta: "Tiempo para pagar y subir tu comprobante" },
  advertencia: { acento: "#f59e0b", etiqueta: "Atención: te queda poco tiempo" },
  alerta: { acento: "#dc2626", etiqueta: "Último momento: tu turno se libera pronto" },
};

/**
 * Recordatorio opcional por notificación push. NUNCA pide permiso al cargar: solo tras tocar el botón, y explica para qué sirve.
 * Los avisos salen del servidor (cron cada minuto); el navegador no programa nada. Sin permiso el temporizador funciona igual.
 */
function RecordatorioPush({ vapidPublica }: { vapidPublica: string | null }) {
  const [estado, setEstado] = useState<"oculto" | "pedir" | "activo" | "bloqueado" | "ios">("oculto");
  const [trabajando, setTrabajando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    if (!vapidPublica || typeof window === "undefined") return;
    const esIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const instalada = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    const soportado = "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";
    // Solo lectura del permiso actual: no se solicita nada aquí.
    const t = setTimeout(() => {
      if (!soportado) return setEstado(esIos && !instalada ? "ios" : "oculto");
      setEstado(Notification.permission === "granted" ? "activo" : Notification.permission === "denied" ? "bloqueado" : "pedir");
    }, 0);
    return () => clearTimeout(t);
  }, [vapidPublica]);

  async function activar() {
    if (!vapidPublica) return;
    setTrabajando(true);
    setMensaje(null);
    try {
      const permiso = await Notification.requestPermission();
      if (permiso !== "granted") return setEstado(permiso === "denied" ? "bloqueado" : "pedir");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveAplicacion(vapidPublica) }));
      const r = await registrar(sub);
      if (!r.ok) return setMensaje(r.error);
      setEstado("activo");
    } catch {
      setMensaje("No pudimos activar el recordatorio en este dispositivo. El temporizador sigue funcionando aquí.");
    } finally {
      setTrabajando(false);
    }
  }

  if (estado === "oculto") return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] leading-snug">
      <BellRing className="size-4 flex-none" aria-hidden />
      {estado === "pedir" ? (
        <>
          <p className="m-0 min-w-0 flex-1">¿Te avisamos? Te enviaremos una notificación cuando falten unos 5 minutos y 1 minuto. Es opcional.</p>
          <button type="button" onClick={() => void activar()} disabled={trabajando} className="min-h-11 rounded-full border-2 border-ink px-4 text-[12.5px] font-bold disabled:opacity-60">
            {trabajando ? "Activando…" : "Activar recordatorio"}
          </button>
        </>
      ) : estado === "activo" ? (
        <p className="m-0 flex-1">Recordatorio activado: te avisaremos cuando falten unos 5 minutos y 1 minuto.</p>
      ) : estado === "ios" ? (
        <p className="m-0 flex-1">En iPhone los recordatorios solo funcionan con StylerNow instalada en la pantalla de inicio (Compartir → «Agregar a pantalla de inicio»).</p>
      ) : (
        <p className="m-0 flex-1">Las notificaciones están bloqueadas en este navegador. El temporizador funciona igual dentro de StylerNow.</p>
      )}
      {mensaje ? <p role="alert" className="m-0 w-full text-danger">{mensaje}</p> : null}
    </div>
  );
}

export function TemporizadorPago({ reservaId, inicial, vapidPublica }: { reservaId: string; inicial: EstadoPagoDirectoCliente; vapidPublica: string | null }) {
  const router = useRouter();
  const [estado, setEstado] = useState(inicial);
  // El desfase se mide al renderizar en el servidor y se corrige con cada consulta; nunca se «cuenta» localmente.
  const [desfase, setDesfase] = useState(() => desfaseReloj(inicial.ahoraMs, Date.now()));
  const [ahora, setAhora] = useState(() => Date.now());
  const [confirmando, setConfirmando] = useState(false);
  const ultima = useRef(0);
  const enCurso = useRef(false);
  const yaRedirigido = useRef(false);

  const sincronizar = useCallback(async (forzar = false) => {
    if (enCurso.current || !puedeConsultar(ultima.current, Date.now(), MIN_ENTRE_CONSULTAS_MS, forzar)) return;
    enCurso.current = true;
    ultima.current = Date.now();
    const t0 = Date.now();
    const r = await consultarEstadoPagoDirecto(reservaId);
    const t1 = Date.now();
    enCurso.current = false;
    if (!r.ok) return;
    setEstado(r.estado);
    setDesfase(desfaseReloj(r.estado.ahoraMs, Math.round((t0 + t1) / 2)));
    setAhora(Date.now());
  }, [reservaId]);

  // Redirige cuando el servidor dice que el pago ya no está en la fase de pago.
  useEffect(() => {
    if (yaRedirigido.current) return;
    if (["VERIFICACION", "CONFIRMADA", "CANCELADA", "VERIFICACION_VENCIDA", "RECHAZADO"].includes(estado.fase)) {
      yaRedirigido.current = true;
      router.replace(`/reserva/${reservaId}`);
    }
  }, [estado.fase, reservaId, router]);

  // Pintado: se recalcula desde el vencimiento del servidor cada segundo (no es la fuente de verdad, solo la pantalla).
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Al volver a StylerNow (otra app, bloqueo de pantalla, pestaña, PWA reanudada): pregunta al servidor y recalcula.
  useEffect(() => {
    const alVolver = () => { if (document.visibilityState === "visible") void sincronizar(); };
    const alMostrar = (e: PageTransitionEvent) => { if (e.persisted) void sincronizar(true); };
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("pageshow", alMostrar);
    window.addEventListener("focus", alVolver);
    window.addEventListener("online", alVolver);
    return () => {
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("pageshow", alMostrar);
      window.removeEventListener("focus", alVolver);
      window.removeEventListener("online", alVolver);
    };
  }, [sincronizar]);

  // Refresco periódico y espaciado, solo con la pantalla visible y en fase de pago.
  useEffect(() => {
    if (estado.fase !== "PAGO") return;
    const t = setInterval(() => { if (document.visibilityState === "visible") void sincronizar(); }, REFRESCO_PERIODICO_MS);
    return () => clearInterval(t);
  }, [estado.fase, sincronizar]);

  const restante = estado.expiraMs !== null ? restanteMs(estado.expiraMs, ahora, desfase) : 0;
  const segundos = segundosParaMostrar(restante);
  const llegoACero = estado.fase === "PAGO" && estado.expiraMs !== null && restante <= 0;

  // Al llegar a cero NO se declara vencido: se confirma con el servidor (puede haber una extensión o bloqueo válido).
  useEffect(() => {
    if (!llegoACero) return;
    const arranque = setTimeout(() => { setConfirmando(true); void sincronizar(true); }, 0);
    const t = setInterval(() => void sincronizar(true), REINTENTO_VENCIDO_MS);
    return () => { clearTimeout(arranque); clearInterval(t); };
  }, [llegoACero, sincronizar]);

  if (estado.fase === "TIEMPO_AGOTADO" || estado.fase === "VENCIDA") {
    const liberado = estado.fase === "VENCIDA" || estado.horarioLiberado;
    return (
      <div role="status" className="flex flex-col gap-2 border-2 border-ink bg-surface p-3">
        <p className="m-0 flex items-center gap-2 text-[14px] font-bold"><TriangleAlert className="size-5 flex-none" aria-hidden />Se terminó el tiempo para pagar</p>
        <p className="m-0 text-[13px]">
          {liberado
            ? "Tu horario fue liberado y otra persona puede tomarlo. Revisa si sigue disponible o elige uno nuevo."
            : "Estamos confirmando con el servidor si tu horario sigue disponible. No lo damos por reservado."}
        </p>
        <p className="m-0 text-[13px]">
          <b>¿Ya hiciste la transferencia?</b> No hagas otra. Contacta a la barbería{estado.negocioNombre ? ` (${estado.negocioNombre})` : ""} e infórmale tu pago para que lo revise; no podemos asegurar que el horario siga reservado ni dar el pago por recibido.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => router.refresh()} className="min-h-11 rounded-full border-2 border-ink px-4 text-[13px] font-bold">Revisar mi horario</button>
          {estado.negocioSlug ? <Link href={`/negocio/${estado.negocioSlug}`} className="inline-flex min-h-11 items-center rounded-full border-2 border-ink px-4 text-[13px] font-bold">Contactar a la barbería</Link> : null}
        </div>
      </div>
    );
  }
  if (estado.fase !== "PAGO" || estado.expiraMs === null) return null;

  const nivel = confirmando && segundos <= 0 ? "alerta" : nivelTemporizador(segundos);
  const cfg = TEXTO_NIVEL[nivel === "vencido" ? "alerta" : nivel];
  const progreso = Math.max(0, Math.min(1, restante / 1000 / DURACION_PAGO_SEG));
  const texto = formatoMMSS(segundos);
  const etiquetaSR = `Tiempo restante para pagar: ${Math.floor(segundos / 60)} minutos y ${segundos % 60} segundos`;
  return (
    <section aria-label="Temporizador de pago" className="flex flex-col gap-2 border-2 border-ink bg-surface p-3">
      <div className="flex items-center gap-2 text-[13px] font-bold">
        {nivel === "alerta" || nivel === "advertencia" ? <TriangleAlert className="size-5 flex-none" aria-hidden /> : <Clock3 className="size-5 flex-none" aria-hidden />}
        <span>{segundos <= 0 ? "Confirmando con el servidor…" : cfg.etiqueta}</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <RelojFlip texto={texto} acento={cfg.acento} />
        <p className="m-0 max-w-[11rem] text-right text-[12px] leading-snug">
          Copia los datos, paga en tu app y vuelve aquí a subir el comprobante.
        </p>
      </div>
      {/* Anuncio para lectores de pantalla solo en cambios de nivel (no cada segundo). */}
      <span className="sr-only" role="timer" aria-live="off">{etiquetaSR}</span>
      <span className="sr-only" role="status" aria-live="polite">{nivel === "normal" ? "" : cfg.etiqueta}</span>
      <div className={estilos.barra} aria-hidden="true">
        <div className={estilos.barraRelleno} style={{ width: `${progreso * 100}%`, background: cfg.acento }} />
      </div>
      <p className="m-0 text-[11.5px] text-text-muted">
        Al subir el comprobante, este tiempo se detiene y la barbería tiene su plazo para verificar el pago (60 minutos por defecto). El comprobante no confirma la cita por sí solo.
      </p>
      <RecordatorioPush vapidPublica={vapidPublica} />
    </section>
  );
}
