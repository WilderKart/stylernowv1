// Captura de pantallas por resolución (solo entorno local de pruebas). Uso: node tests/e2e/capturar-responsive.mjs <etiqueta> <ruta> [<ruta>...]
import { chromium } from "@playwright/test";
const BASE = process.env.BASE ?? "http://localhost:3100";
const [etiqueta, ...rutas] = process.argv.slice(2);
const tamanos = [["movil375",375,812],["movil390",390,844],["movil430",430,932],["tablet768",768,1024],["portatil1280",1280,800],["escritorio1440",1440,900],["amplio1920",1920,1080]];
const browser = await chromium.launch();
const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const p0 = await ctx0.newPage();
await p0.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await p0.waitForTimeout(9000);
await p0.locator('input[name="email"]').pressSequentially(process.env.QA_EMAIL ?? "dueno-a@poc.test", { delay: 15 });
await p0.locator('input[name="password"]').pressSequentially(process.env.QA_PASS ?? "Poc#Passw0rd!2026", { delay: 15 });
for (let i = 0; i < 30; i++) { const v = await p0.evaluate(() => document.querySelector('[name="cf-turnstile-response"]')?.value?.length ?? 0); if (v > 0) break; await p0.waitForTimeout(1000); }
await p0.keyboard.press("Enter");
await p0.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 }).catch(() => console.log("login no completó:", p0.url()));
const estado = await ctx0.storageState();
for (const ruta of rutas) {
  for (const [nombre, w, h] of tamanos) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, storageState: estado });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/${ruta.replace(/^\/+/, "")}`,{ waitUntil: "domcontentloaded", timeout: 90000 }).catch((e) => console.log("goto error:", String(e).slice(0, 160)));
    await p.waitForTimeout(3500);
    const desborde = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const archivo = `docs/responsive/capturas/${etiqueta}_${ruta.replace(/^\/+/, "").replace(/\W+/g, "_")}_${nombre}.png`;
    await p.screenshot({ path: archivo, fullPage: true });
    console.log(nombre, w + "x" + h, "scrollHorizontal=" + desborde, p.url().replace(BASE, ""));
    await ctx.close();
  }
}
await browser.close();
