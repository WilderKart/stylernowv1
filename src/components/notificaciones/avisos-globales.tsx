"use client";

import { ActivarAvisos } from "@/components/notificaciones/activar-avisos";
import { createClient } from "@/lib/supabase/client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/**
 * Avisos (push) para TODA persona con sesión, no solo para el panel del negocio:
 *  1. Invita a activar los avisos en clientes y equipo (el panel y el SuperAdmin ya traen su propia invitación en su layout).
 *  2. Cuando llega un aviso y la persona ya está mirando esa misma pantalla, el sistema no muestra una notificación aparte:
 *     el service worker se lo pasa a la página, que lo muestra como un aviso animado en pantalla, con sonido y vibración.
 * El sonido solo suena si el navegador ya permitió audio (la persona tocó la página); la vibración solo existe en Android.
 */
const RUTA_SONIDO = "/sounds/soporte-mensaje.mp3";

type MensajePush = { tipo?: string; id?: string; titulo?: string; cuerpo?: string; ruta?: string };

export function AvisosGlobales() {
  const pathname = usePathname();
  const router = useRouter();
  const [clave, setClave] = useState<string | null>(null);
  const propio = pathname.startsWith("/panel") || pathname.startsWith("/admin");

  // 1. ¿Hay sesión? Si sí, se pide la clave pública para ofrecer el registro del dispositivo.
  useEffect(() => {
    if (propio) return;
    let vivo = true;
    void (async () => {
      try {
        const { data } = await createClient().auth.getSession();
        if (!data.session) return;
        const r = await fetch("/api/notificaciones/clave", { cache: "no-store" });
        if (!r.ok) return;
        const { clave: k } = (await r.json()) as { clave: string | null };
        if (vivo && k) setClave(k);
      } catch {
        /* sin red: se intenta en la próxima navegación */
      }
    })();
    return () => {
      vivo = false;
    };
  }, [propio]);

  // 2. Aviso en pantalla (con sonido y vibración) cuando el push llega con la pantalla abierta.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const alMensaje = (e: MessageEvent<MensajePush>) => {
      const m = e.data;
      if (!m || m.tipo !== "sn-push") return;
      try {
        navigator.vibrate?.([300, 120, 300, 120, 600]);
      } catch {
        /* sin vibración en este dispositivo */
      }
      try {
        const audio = new Audio(RUTA_SONIDO);
        audio.volume = 0.9;
        void audio.play().catch(() => {});
      } catch {
        /* el navegador no dejó reproducir: queda el aviso visual */
      }
      const ruta = typeof m.ruta === "string" && m.ruta.startsWith("/") && !m.ruta.startsWith("//") ? m.ruta : null;
      toast(m.titulo ?? "StylerNow", {
        id: m.id,
        description: m.cuerpo,
        duration: 12_000,
        action: ruta ? { label: "Ver", onClick: () => router.push(ruta) } : undefined,
      });
      // La página puede no refrescarse sola: se pide datos nuevos para que el estado de la reserva o el pago aparezca ya.
      router.refresh();
    };
    navigator.serviceWorker.addEventListener("message", alMensaje);
    return () => navigator.serviceWorker.removeEventListener("message", alMensaje);
  }, [router]);

  if (propio || !clave) return null;
  return <ActivarAvisos vapidPublica={clave} />;
}
