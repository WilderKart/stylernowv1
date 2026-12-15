"use client";

import { desfaseReloj, restanteMs, segundosParaMostrar } from "@/lib/pagos-directos/temporizador";
import { formatoCuenta } from "@/lib/pagos-directos/odometro";
import { useEffect, useState } from "react";
import { BarraProgreso, Odometro } from "./odometro";

export type VarianteCuenta = "cliente" | "barberia";

const ACENTO = { normal: "#ff7a1a", advertencia: "#f59e0b", alerta: "#dc2626" } as const;

/** Nivel por variante: el cliente tiene 10 min (alerta < 2 min); la barbería tiene hasta 60 min (alerta < 5 min, advertencia < 15 min). */
export function nivelCuenta(variante: VarianteCuenta, segundos: number): keyof typeof ACENTO {
  if (variante === "cliente") return segundos < 120 ? "alerta" : segundos < 240 ? "advertencia" : "normal";
  return segundos < 300 ? "alerta" : segundos < 900 ? "advertencia" : "normal";
}

/** Segundos restantes según el reloj del SERVIDOR. Hidratación segura (primer render solo con datos del servidor) y se repinta al volver a la pestaña. */
export function useSegundosRestantes(expiraMs: number, ahoraServidorMs: number): { segundos: number; restante: number } {
  const [desfase, setDesfase] = useState(0);
  const [ahora, setAhora] = useState(ahoraServidorMs);

  useEffect(() => {
    const t0 = setTimeout(() => { setDesfase(desfaseReloj(ahoraServidorMs, Date.now())); setAhora(Date.now()); }, 0);
    const t = setInterval(() => setAhora(Date.now()), 1000);
    const repintar = () => { if (document.visibilityState === "visible") setAhora(Date.now()); };
    document.addEventListener("visibilitychange", repintar);
    window.addEventListener("pageshow", repintar);
    return () => { clearTimeout(t0); clearInterval(t); document.removeEventListener("visibilitychange", repintar); window.removeEventListener("pageshow", repintar); };
  }, [ahoraServidorMs]);

  const restante = restanteMs(expiraMs, ahora, desfase);
  const segundos = segundosParaMostrar(restante);
  return { segundos, restante };
}

/**
 * Cuenta regresiva reutilizable con odómetro. El vencimiento (`expiraMs`) y la hora del servidor (`ahoraServidorMs`) vienen de la
 * base de datos; aquí solo se pinta. No hay pausar, reiniciar ni saltar. Hidratación segura: el primer render usa SOLO la hora del
 * servidor y el reloj del navegador se ajusta al montar. Al volver a la pestaña (visibilitychange/pageshow) se repinta de inmediato.
 */
export function CuentaRegresiva({ expiraMs, ahoraServidorMs, variante, duracionSeg, compacta = false, alLlegarACero }: {
  expiraMs: number;
  ahoraServidorMs: number;
  variante: VarianteCuenta;
  /** Duración total del plazo, para la barra de progreso (cliente 600 s; barbería: su plazo configurado). */
  duracionSeg?: number;
  compacta?: boolean;
  alLlegarACero?: () => void;
}) {
  const { segundos, restante } = useSegundosRestantes(expiraMs, ahoraServidorMs);
  const nivel = nivelCuenta(variante, segundos);
  const acento = ACENTO[nivel];

  useEffect(() => {
    if (segundos <= 0 && alLlegarACero) alLlegarACero();
  }, [segundos, alLlegarACero]);

  const total = duracionSeg ?? (variante === "cliente" ? 600 : 3600);
  const texto = formatoCuenta(segundos);
  return (
    <span className={compacta ? "inline-flex items-center gap-2" : "flex flex-col gap-2"} data-nivel={nivel}>
      <Odometro texto={texto} acento={acento} compacto={compacta} />
      <span className="sr-only" role="timer" aria-live="off">{`Tiempo restante: ${Math.floor(segundos / 60)} minutos y ${segundos % 60} segundos`}</span>
      {compacta ? null : <BarraProgreso progreso={restante / 1000 / total} acento={acento} />}
    </span>
  );
}
