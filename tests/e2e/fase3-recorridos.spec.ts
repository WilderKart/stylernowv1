import { expect, type Page } from "@playwright/test";
import { iniciarSesion, test } from "./fixtures";

/**
 * Fase 3 (E2E por perfil) + Fase 4 (accesibilidad y UX). Recorre las pantallas estáticas de cada rol con sesión real y mide, por ruta:
 *  · que cargue (sin 4xx/5xx, sin pantalla de error de Next) y que no haya desbordamiento horizontal,
 *  · accesibilidad básica: idioma, zoom permitido, imágenes con alt, botones/enlaces/campos con nombre accesible,
 *  · tamaño de objetivos táctiles (mínimo 24 px, criterio AA de WCAG 2.2; los de menos de 44 px se anotan como aviso).
 * Además comprueba el control de acceso entre roles: una persona sin el rol no debe ver el contenido de otra superficie.
 * Todo corre contra la base LOCAL; no hay pagos ni correos reales.
 */

const RUTAS: Record<string, { correo: string; destino: string; rutas: string[] }> = {
  cliente: {
    correo: "e2e-cliente@stylernow.test",
    destino: "/cuenta",
    rutas: ["/cuenta", "/perfil", "/mis-reservas", "/favoritos", "/notificaciones", "/ofertas", "/lealtad", "/referidos", "/gift-cards", "/membresias", "/ajustes"],
  },
  dueño: {
    correo: "e2e-dueno@stylernow.test",
    destino: "/panel",
    rutas: [
      "/panel", "/panel/agenda", "/panel/servicios", "/panel/staff", "/panel/sedes", "/panel/crm", "/panel/lista-espera", "/panel/pos",
      "/panel/reportes", "/panel/ganancias", "/panel/soporte", "/panel/suscripcion", "/panel/promociones", "/panel/inventario",
      "/panel/wallet", "/panel/politica", "/panel/perfil-publico", "/panel/lealtad", "/panel/pagos", "/panel/cobros", "/panel/libro",
    ],
  },
  staff: {
    correo: "e2e-staff@stylernow.test",
    destino: "/staff",
    rutas: ["/staff", "/staff/agenda", "/staff/clientes", "/staff/ganancias", "/staff/lealtad", "/staff/nivel"],
  },
  guardián: {
    correo: "e2e-guardian@stylernow.test",
    destino: "/panel/agenda",
    rutas: ["/panel/agenda", "/panel/lista-espera", "/panel/crm"],
  },
  superadmin: {
    correo: "e2e-superadmin@stylernow.test",
    destino: "/admin",
    rutas: [
      "/admin", "/admin/negocios", "/admin/usuarios", "/admin/planes", "/admin/soporte", "/admin/auditoria", "/admin/comisiones",
      "/admin/libro", "/admin/reportes", "/admin/sistema", "/admin/moderacion", "/admin/verificaciones", "/admin/configuracion",
    ],
  },
};

const PUBLICAS = ["/", "/para-negocios", "/login", "/registro", "/legal/terminos", "/legal/politica-de-datos", "/negocio/e2e-barberia", "/negocio/e2e-barberia/reservar"];

/** Mide accesibilidad y objetivos táctiles en la página actual. Devuelve problemas (fallan) y avisos (solo informan). */
async function auditarPagina(page: Page) {
  return page.evaluate(() => {
    const problemas: string[] = [];
    const avisos: string[] = [];
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
    };
    const nombreDe = (el: Element) => {
      const h = el as HTMLElement;
      if (h.getAttribute("aria-label")?.trim()) return true;
      const lb = h.getAttribute("aria-labelledby");
      if (lb && lb.split(/\s+/).some((id) => document.getElementById(id)?.textContent?.trim())) return true;
      if (h.getAttribute("title")?.trim()) return true;
      if ((h.textContent ?? "").trim()) return true;
      if (h.querySelector("img[alt]:not([alt=''])")) return true;
      if (h.querySelector("svg title")) return true;
      return false;
    };
    const rotulo = (el: Element) => `${el.tagName.toLowerCase()}${(el as HTMLElement).id ? "#" + (el as HTMLElement).id : ""}${(el.getAttribute("class") ?? "").split(" ")[0] ? "." + (el.getAttribute("class") ?? "").split(" ")[0] : ""}`;

    if (!document.documentElement.lang) problemas.push("html sin atributo lang");
    const vp = document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";
    if (/user-scalable\s*=\s*(no|0)/i.test(vp) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(vp)) problemas.push(`zoom bloqueado: ${vp}`);

    document.querySelectorAll("img").forEach((img) => {
      if (!visible(img)) return;
      if (img.getAttribute("aria-hidden") === "true" || img.getAttribute("role") === "presentation") return;
      if (!img.hasAttribute("alt")) problemas.push(`img sin alt: ${img.getAttribute("src")?.slice(0, 50)}`);
    });
    document.querySelectorAll("button, a[href], [role='button']").forEach((el) => {
      if (!visible(el)) return;
      if (!nombreDe(el)) problemas.push(`${rotulo(el)} sin nombre accesible`);
    });
    document.querySelectorAll("input, select, textarea").forEach((el) => {
      const i = el as HTMLInputElement;
      if (["hidden", "submit", "button", "reset"].includes(i.type) || !visible(el)) return;
      if (i.closest("[aria-hidden=\"true\"]") || i.getAttribute("aria-hidden") === "true") return; // campo oculto a propósito (se abre desde un botón)
      const conLabel = i.labels && i.labels.length > 0;
      if (!conLabel && !nombreDe(el) && !i.getAttribute("placeholder")) problemas.push(`${rotulo(el)} (${i.type}) sin etiqueta`);
    });
    const h1 = document.querySelectorAll("h1").length;
    if (h1 === 0) avisos.push("sin h1");

    const chicos: string[] = [];
    document.querySelectorAll("button, a[href], [role='button'], input:not([type=hidden]), select").forEach((el) => {
      if (!visible(el)) return;
      let objetivo = el as HTMLElement;
      const inp = el as HTMLInputElement;
      const propio = (el as HTMLElement).getBoundingClientRect();
      const lab = el.tagName === "INPUT" && inp.labels && inp.labels.length > 0 ? (inp.labels[0] as HTMLElement) : null;
      // Casilla/interruptor personalizado: si la etiqueta envuelve al campo (o el campo mide ~0), el área táctil es la etiqueta.
      if (lab && (lab.contains(el) || propio.width <= 2 || propio.height <= 2)) objetivo = lab;
      if (el.tagName === "INPUT" && (inp.getAttribute("aria-hidden") === "true" || inp.className.includes("sr-only"))) return;
      const r = objetivo.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) {
        // Un enlace dentro de un párrafo de texto está exento (criterio de WCAG 2.5.8).
        const enTexto = el.tagName === "A" && el.parentElement && getComputedStyle(el).display === "inline";
        if (!enTexto) chicos.push(`${rotulo(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      } else if (r.width < 44 || r.height < 44) {
        avisos.push(`objetivo < 44px: ${rotulo(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    });
    if (chicos.length) problemas.push(`objetivos táctiles < 24px: ${chicos.slice(0, 6).join(", ")}`);
    return { problemas, avisos: avisos.slice(0, 8) };
  });
}

async function revisarRuta(page: Page, ruta: string, hallazgos: string[], avisosTotales: string[]) {
  const respuesta = await page.goto(ruta, { waitUntil: "domcontentloaded" }).catch((e: Error) => {
    if (String(e).includes("ERR_ABORTED")) return null; // redirección del cliente a mitad de la carga; se mide la página final
    throw e;
  });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const estado = respuesta?.status() ?? 0;
  if (estado >= 400) hallazgos.push(`${ruta}: HTTP ${estado}`);
  const cuerpo = (await page.locator("body").innerText().catch(() => "")) || "";
  if (/Application error|Internal Server Error|This page couldn.t load/i.test(cuerpo)) hallazgos.push(`${ruta}: pantalla de error`);
  const desborda = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (desborda) hallazgos.push(`${ruta}: desbordamiento horizontal`);
  const { problemas, avisos } = await auditarPagina(page);
  for (const p of problemas) hallazgos.push(`${ruta}: ${p}`);
  for (const a of avisos) avisosTotales.push(`${ruta}: ${a}`);
}

test("públicas: carga, accesibilidad y objetivos táctiles", async ({ page }, info) => {
  const hallazgos: string[] = [];
  const avisos: string[] = [];
  for (const ruta of PUBLICAS) await revisarRuta(page, ruta, hallazgos, avisos);
  if (avisos.length) info.annotations.push({ type: "avisos", description: avisos.join("\n") });
  expect(hallazgos, hallazgos.join("\n")).toEqual([]);
});

for (const [rol, cfg] of Object.entries(RUTAS)) {
  test(`${rol}: recorrido completo, accesibilidad y objetivos táctiles`, async ({ page }, info) => {
    test.setTimeout(420_000);
    await iniciarSesion(page, cfg.correo, cfg.destino);
    const hallazgos: string[] = [];
    const avisos: string[] = [];
    for (const ruta of cfg.rutas) await revisarRuta(page, ruta, hallazgos, avisos);
    if (avisos.length) info.annotations.push({ type: "avisos", description: avisos.join("\n") });
    expect(hallazgos, hallazgos.join("\n")).toEqual([]);
  });
}

// Control de acceso entre superficies: quien no tiene el rol no debe ver el contenido de otra.
const PROHIBIDAS: { rol: string; correo: string; destino: string; ruta: string; patronProhibido: RegExp }[] = [
  { rol: "cliente", correo: "e2e-cliente@stylernow.test", destino: "/cuenta", ruta: "/panel", patronProhibido: /^\/panel(?!\/onboarding)(\/|$)/ },
  { rol: "cliente", correo: "e2e-cliente@stylernow.test", destino: "/cuenta", ruta: "/admin", patronProhibido: /^\/admin(\/|$)/ },
  { rol: "dueño", correo: "e2e-dueno@stylernow.test", destino: "/panel", ruta: "/admin", patronProhibido: /^\/admin(\/|$)/ },
  { rol: "staff", correo: "e2e-staff@stylernow.test", destino: "/staff", ruta: "/admin", patronProhibido: /^\/admin(\/|$)/ },
  { rol: "staff", correo: "e2e-staff@stylernow.test", destino: "/staff", ruta: "/panel/servicios", patronProhibido: /^\/panel\/servicios(\/|$)/ },
];
for (const c of PROHIBIDAS) {
  test(`acceso: ${c.rol} no entra a ${c.ruta}`, async ({ page }) => {
    await iniciarSesion(page, c.correo, c.destino);
    const respuesta = await page.goto(c.ruta, { waitUntil: "domcontentloaded" }).catch((e: Error) => {
      if (String(e).includes("ERR_ABORTED")) return null; // la redirección del cliente interrumpió la navegación: es el bloqueo esperado
      throw e;
    });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    const ruta = new URL(page.url()).pathname;
    // Con streaming (loading.tsx) el 403 de forbidden() puede llegar con HTTP 200: cuenta como bloqueo si se muestra la página 403.
    const pagina403 = await page.getByRole("heading", { name: "No tienes acceso a esta sección" }).isVisible().catch(() => false);
    const bloqueado = !c.patronProhibido.test(ruta) || (respuesta?.status() ?? 200) >= 400 || respuesta === null || pagina403;
    expect(bloqueado, `${c.rol} llegó a ${ruta} (HTTP ${respuesta?.status()})`).toBe(true);
  });
}
