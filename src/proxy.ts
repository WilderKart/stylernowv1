import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { esRutaPublica } from "@/lib/routing/route-registry";

/**
 * ADR-015 — middleware liviano y consciente del Route Registry: decide
 * público/protegido con un import estático (`route-registry.ts`, cero DB) y
 * redirige a `/login` si falta sesión en una ruta protegida. Nunca resuelve
 * rol, onboarding ni permisos aquí — eso vive server-side: en el panel, con
 * `verificarAccesoPanel()` (`lib/auth/verificar-acceso-panel.ts`, el guardia realmente
 * usado); `requireRole()` existe pero hoy no tiene llamadores (H-13). La autorización real
 * de cada dato la imponen además las funciones SQL y RLS (Edge Middleware no debe cargar
 * con una consulta a DB).
 */
/**
 * CSP con nonce por petición (6.5). Por defecto en modo SOLO REPORTE (no bloquea nada, el navegador anota las
 * violaciones en la consola): se activa de verdad con CSP_ENFORCE=1 cuando se confirme que no hay violaciones en
 * mapa, login con Google y checkout. Next lee el nonce del encabezado de la petición y lo aplica a sus scripts.
 */
function construirCsp(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com https://sdk.mercadopago.com https://http2.mlstatic.com${dev ? " 'unsafe-eval'" : ""}`,
    // Cloudflare Turnstile (anti-bots de registro, ingreso y recuperación) se dibuja en un iframe propio.
    // Mercado Pago (Checkout Pro en modal): SDK, iframes del checkout, imágenes y llamadas del propio checkout.
    "frame-src 'self' https://challenges.cloudflare.com https://mercadopago.com https://mercadopago.com.co https://*.mercadopago.com https://*.mercadopago.com.co https://mercadolibre.com https://*.mercadolibre.com https://*.mercadolibre.com.co",
    "style-src 'self' 'unsafe-inline'",
    // res.cloudinary.com: fotos de Staff cuando el adaptador Cloudinary está configurado (decisión B).
    "img-src 'self' blob: data: https://*.supabase.co https://res.cloudinary.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.mlstatic.com https://*.mercadopago.com https://*.mercadolibre.com https://*.mercadolivre.com",
    "font-src 'self' data:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.mercadopago.com https://*.mercadolibre.com https://*.mlstatic.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = construirCsp(nonce);
  const cabeceraCsp = process.env.CSP_ENFORCE === "1" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Id de petición para la auditoría (migración 123): lo genera SIEMPRE el servidor, nunca se acepta
  // el que mande el navegador. createClient() lo reenvía a PostgREST y la base lo guarda en evento_auditoria.
  // El id que mande el cliente (p. ej. Mercado Pago, que lo firma) se conserva aparte; nunca se confía el valor
  // entrante: se borra siempre antes y solo lo escribe el servidor.
  requestHeaders.delete("x-request-id-origen");
  const idEntrante = request.headers.get("x-request-id");
  if (idEntrante) requestHeaders.set("x-request-id-origen", idEntrante.slice(0, 200));
  requestHeaders.set("x-request-id", crypto.randomUUID());
  requestHeaders.set(cabeceraCsp, csp);

  const { pathname, search } = request.nextUrl;
  const { response, user, sesionRevocada } = await updateSession(request, requestHeaders, {
    // /api/** también valida la revocación de sesión (session_version): un Route Handler no debe
    // seguir sirviendo datos con un JWT revocado. Webhooks y cron no llevan sesión de usuario.
    rutaProtegida: pathname.startsWith("/api/")
      ? !pathname.startsWith("/api/webhooks/") && !pathname.startsWith("/api/cron/")
      : !esRutaPublica(pathname),
  });
  response.headers.set(cabeceraCsp, csp);
  // En modo solo-reporte el navegador ignora frame-ancestors; estas tres sí se aplican siempre (solo en la respuesta,
  // nunca en la petición: si estuvieran en la petición Next tomaría este CSP sin script-src y no pondría el nonce).
  if (cabeceraCsp !== "Content-Security-Policy") {
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  }

  // Session Version (migración 181): la sesión quedó revocada (cambio de contraseña, suspensión,
  // traslado…). `updateSession` ya la cerró y limpió las cookies; se reenvía esa limpieza al redirect.
  if (sesionRevocada && pathname.startsWith("/api/")) {
    // API: 401 JSON (nunca redirect a HTML). Se conserva la limpieza de cookies de updateSession.
    const r = NextResponse.json({ error: "session_revoked" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  }
  if (sesionRevocada) {
    const login = new URL("/login", request.url);
    login.searchParams.set("revocada", "1");
    login.searchParams.set("next", `${pathname}${search}`);
    const r = NextResponse.redirect(login);
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  }

  // ADR-015 auditoría (2026-09-16, evidencia real con curl+sesión): las
  // rutas /api/** (Route Handlers) NUNCA pasan por el redirect a /login —
  // ya devuelven su propio 401/403 real (verificado: sin cookie → 401,
  // Guardian sin permiso → 403). Redirigirlas aquí las rompía: un consumidor
  // de API recibía un 307 a una página HTML en vez del 401 esperado.
  if (pathname.startsWith("/api/")) return response;

  // Registro sin completar (migración 127): la sesión existe desde que se valida el código, pero la
  // cuenta no está creada hasta «Crear cuenta». Ninguna página abre hasta entonces: todo vuelve al
  // paso de registro. La marca vive en app_metadata, que el usuario no puede editar, y `user` viene
  // de getUser() (servidor de Auth), no de una cookie que el navegador pueda alterar.
  if (user?.app_metadata?.registro_pendiente === true && !rutaPermitidaConRegistroPendiente(pathname)) {
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  if (!user && !esRutaPublica(pathname)) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  // Páginas de una sesión iniciada o de una ruta protegida: nunca al caché del navegador ni al bfcache.
  // Así, tras cerrar sesión, el botón "atrás" no muestra desde memoria datos privados de la pantalla anterior.
  if (user || !esRutaPublica(pathname)) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  }

  return response;
}

/** Con el registro pendiente solo se puede completar el registro, cerrar sesión o leer los textos legales. */
function rutaPermitidaConRegistroPendiente(pathname: string) {
  return pathname === "/login" || pathname.startsWith("/login/") || pathname.startsWith("/auth/") || pathname.startsWith("/legal/");
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|robots.txt|sitemap.xml|\\.well-known|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)",
  ],
};
