"use client";

import { guardarPreferencias, leerPreferencias, pagosNuevos, type PreferenciasAlertasPagos, PREFERENCIAS_APAGADAS } from "@/lib/pagos-directos/preferencias-alertas";
import { prepararAudio, reproducirAviso } from "@/lib/soporte/sonido";
import { BellRing } from "lucide-react";
import { useEffect, useRef, useState } from "react";

function almacen(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

/** Interruptores de sonido y vibración (apagados por defecto). Con el panel cerrado, el aviso lo da el push que activa cada persona aparte. */
export function PreferenciasAlertasPagos({ userId }: { userId: string }) {
  const [p, setP] = useState<PreferenciasAlertasPagos>(PREFERENCIAS_APAGADAS);
  const [permiso, setPermiso] = useState<"no_soportado" | "default" | "granted" | "denied">("no_soportado");
  useEffect(() => {
    const t = setTimeout(() => {
      setP(leerPreferencias(almacen(), userId));
      setPermiso(typeof Notification === "undefined" ? "no_soportado" : Notification.permission);
    }, 0);
    return () => clearTimeout(t);
  }, [userId]);

  function cambiar(parcial: Partial<PreferenciasAlertasPagos>) {
    const nueva = { ...p, ...parcial };
    setP(nueva);
    guardarPreferencias(almacen(), userId, nueva);
    // Vista previa (el toque de la persona también desbloquea el audio del navegador).
    if (parcial.sonido) { prepararAudio(); reproducirAviso(true); }
    if (parcial.vibracion) { try { navigator.vibrate?.([120, 80, 120]); } catch { /* no todos los dispositivos vibran */ } }
  }

  return (
    <fieldset className="flex flex-col gap-2 border-2 border-border p-3 text-[13px]">
      <legend className="flex items-center gap-1.5 px-1 text-[13px] font-bold"><BellRing className="size-4" aria-hidden />Avisos de comprobantes nuevos (opcional)</legend>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={p.sonido} onChange={(e) => cambiar({ sonido: e.target.checked })} className="size-5" />
        Sonido en esta pantalla cuando llegue un comprobante
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={p.vibracion} onChange={(e) => cambiar({ vibracion: e.target.checked })} className="size-5" />
        Vibración en este dispositivo (si lo permite)
      </label>
      <p className="m-0 text-[12px] text-text-muted">
        {permiso === "granted"
          ? "Las notificaciones del dispositivo están activas: te avisan aunque StylerNow esté en segundo plano."
          : permiso === "denied"
            ? "Las notificaciones están bloqueadas en este navegador. Los pagos funcionan igual; revisa esta pantalla."
            : "Para recibir avisos con StylerNow cerrada activa las notificaciones del dispositivo desde el aviso del panel. En iPhone solo funcionan con la app instalada en la pantalla de inicio. Es opcional: los pagos funcionan igual sin avisos."}
      </p>
    </fieldset>
  );
}

/**
 * Observa la lista de pagos por revisar. Si aparece un comprobante nuevo con el panel abierto: aviso visual SIEMPRE y, solo si la
 * persona lo activó, sonido y/o vibración. No pide permisos ni programa nada: la lista llega del servidor (Realtime + refresco).
 */
export function AlertaNuevosPagos({ userId, idsPagos }: { userId: string; idsPagos: string[] }) {
  const vistos = useRef<Set<string> | null>(null);
  const [aviso, setAviso] = useState<number>(0);
  const clave = idsPagos.join("|");
  useEffect(() => {
    const ids = clave ? clave.split("|") : [];
    if (vistos.current === null) { vistos.current = new Set(ids); return; }
    const nuevos = pagosNuevos(vistos.current, ids);
    ids.forEach((i) => vistos.current!.add(i));
    if (nuevos.length === 0) return;
    const t = setTimeout(() => {
      setAviso(nuevos.length);
      const pref = leerPreferencias(almacen(), userId);
      if (pref.sonido) reproducirAviso(true);
      if (pref.vibracion) { try { navigator.vibrate?.([200, 100, 200]); } catch { /* sin vibración */ } }
    }, 0);
    return () => clearTimeout(t);
  }, [clave, userId]);
  if (aviso === 0) return null;
  return (
    <p role="status" aria-live="polite" className="border-l-4 border-accent bg-accent-soft px-3 py-2 text-[13px] font-bold">
      {aviso === 1 ? "Llegó un comprobante nuevo por verificar." : `Llegaron ${aviso} comprobantes nuevos por verificar.`}
      <button type="button" onClick={() => setAviso(0)} className="ml-3 min-h-11 underline">Entendido</button>
    </p>
  );
}
