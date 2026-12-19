/**
 * Service Worker — StylerNow (02-UX/03_Client_PWA.md).
 *
 * Cachea SOLO el shell de la app (JS/CSS/fuentes/imágenes estáticas) para carga
 * instantánea en visitas posteriores. Nunca cachea datos transaccionales
 * (disponibilidad, estado de Reservas, respuestas de RPC/REST de Supabase) —
 * eso siempre va a red, y sin conexión se muestra "sin conexión" explícito en
 * vez de un dato potencialmente obsoleto sobre disponibilidad real.
 *
 * Estrategia: network-first para documentos HTML (para no servir una versión
 * vieja de una página que cambió), cache-first para assets con hash en el
 * nombre (_next/static, inmutables por definición de Next.js).
 */

const VERSION = "v3";
const CACHE_SHELL = `stylernow-shell-${VERSION}`;

// Nunca cachear estas rutas, aunque coincidan por método/origen: son siempre
// datos en vivo (auth, pagos, RPC de Supabase, webhooks propios).
const NUNCA_CACHEAR = [/\/api\//, /\/auth\//, /supabase\.co/];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_SHELL).then((cache) => cache.addAll(["/manifest.json"])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((claves) =>
        Promise.all(claves.filter((c) => c !== CACHE_SHELL).map((c) => caches.delete(c)))
      )
      .then(() => self.clients.claim())
  );
});

// ── Web Push (migración 124) ────────────────────────────────────────────────
// El servidor cifra el aviso (RFC 8291); aquí llega ya descifrado como JSON
// { id, titulo, cuerpo, ruta }. Solo se abren rutas internas del mismo origen.
const RUTA_INTERNA = /^\/(?!\/)[A-Za-z0-9\-_/]*$/;

function rutaSegura(ruta) {
  return typeof ruta === "string" && ruta.length <= 200 && RUTA_INTERNA.test(ruta) ? ruta : "/notificaciones";
}

self.addEventListener("push", (event) => {
  let datos = {};
  try {
    datos = event.data ? event.data.json() : {};
  } catch {
    datos = {};
  }
  const titulo = typeof datos.titulo === "string" && datos.titulo ? datos.titulo.slice(0, 120) : "StylerNow";
  const cuerpo = typeof datos.cuerpo === "string" ? datos.cuerpo.slice(0, 300) : "";
  const ruta = rutaSegura(datos.ruta);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      // Si ya estás mirando justo esa pantalla (ventana visible Y con foco), no se repite con una notificación del sistema: se le pide a la
      // página que lo muestre con sonido, vibración y un aviso en pantalla (componente AvisosGlobales).
      const viendola = ventanas.filter((v) => {
        if (v.visibilityState !== "visible" || !v.focused || !v.url.startsWith(self.location.origin)) return false;
        try {
          return new URL(v.url).pathname === ruta;
        } catch {
          return false;
        }
      });
      if (viendola.length > 0) {
        viendola.forEach((v) => v.postMessage({ tipo: "sn-push", id: datos.id, titulo, cuerpo, ruta }));
        return undefined;
      }
      return self.registration.showNotification(titulo, {
        body: cuerpo,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        // Con tag, el sistema agrupa; renotify hace que vuelva a sonar y vibrar aunque ya hubiera una igual.
        tag: typeof datos.id === "string" ? datos.id : "stylernow",
        renotify: true,
        silent: false,
        // Se queda en pantalla hasta que la persona la atienda (flujo en vivo: pago, confirmación, cita).
        requireInteraction: true,
        // Vibración larga y reconocible (Android; iOS no la permite). El sonido es el predeterminado del sistema para notificaciones.
        vibrate: [300, 120, 300, 120, 600],
        actions: [{ action: "abrir", title: "Abrir" }],
        timestamp: Date.now(),
        data: { ruta },
      });
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destino = new URL(rutaSegura(event.notification.data && event.notification.data.ruta), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      for (const v of ventanas) {
        if (v.url.startsWith(self.location.origin) && "focus" in v) {
          return v.focus().then((f) => (f && "navigate" in f ? f.navigate(destino) : undefined));
        }
      }
      return self.clients.openWindow(destino);
    })
  );
});

function esDatoTransaccional(url) {
  return NUNCA_CACHEAR.some((patron) => patron.test(url));
}

function esAssetInmutable(url) {
  return url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || esDatoTransaccional(request.url)) return;

  // Assets con hash: cache-first, nunca cambian de contenido bajo el mismo nombre.
  if (esAssetInmutable(url)) {
    event.respondWith(
      caches.open(CACHE_SHELL).then(async (cache) => {
        const cacheado = await cache.match(request);
        if (cacheado) return cacheado;
        const respuesta = await fetch(request);
        // Solo respuestas completas: un 206 (parcial, p. ej. audio o video por rangos) no se puede guardar en caché.
        if (respuesta.status === 200 && respuesta.type === "basic") cache.put(request, respuesta.clone()).catch(() => {});
        return respuesta;
      })
    );
    return;
  }

  // Documentos y el resto del shell: red primero, cache como respaldo offline.
  event.respondWith(
    fetch(request)
      .then((respuesta) => {
        if (respuesta.status === 200 && respuesta.type === "basic") {
          const copia = respuesta.clone();
          caches.open(CACHE_SHELL).then((cache) => cache.put(request, copia)).catch(() => {});
        }
        return respuesta;
      })
      .catch(async () => {
        const cacheado = await caches.match(request);
        if (cacheado) return cacheado;
        if (request.mode === "navigate") {
          const offline = await caches.match("/");
          if (offline) return offline;
        }
        return new Response("Sin conexión", { status: 503, statusText: "Offline" });
      })
  );
});
