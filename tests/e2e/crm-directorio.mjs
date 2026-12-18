// Prueba funcional + visual del directorio de clientes (CRM). Solo entorno local con datos de prueba.
import { chromium } from "@playwright/test";
const BASE = process.env.BASE ?? "http://localhost:3100";
const browser = await chromium.launch();
const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const p0 = await ctx0.newPage();
await p0.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await p0.waitForTimeout(9000);
await p0.locator('input[name="email"]').pressSequentially("dueno-a@poc.test", { delay: 15 });
await p0.locator('input[name="password"]').pressSequentially("Poc#Passw0rd!2026", { delay: 15 });
for (let i = 0; i < 30; i++) { const v = await p0.evaluate(() => document.querySelector('[name="cf-turnstile-response"]')?.value?.length ?? 0); if (v > 0) break; await p0.waitForTimeout(1000); }
await p0.keyboard.press("Enter");
await p0.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 });
const estado = await ctx0.storageState();

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: estado });
const p = await ctx.newPage();
await p.goto(`${BASE}/panel/crm`, { waitUntil: "domcontentloaded" });
const tarjetas = () => p.locator('section[aria-label="Directorio de clientes"] ul li a');
const espera = async () => { await p.waitForTimeout(900); await p.waitForFunction(() => !document.querySelector('section[aria-label="Directorio de clientes"] ul[aria-busy="true"]'), null, { timeout: 30000 }); };
const nombres = async () => (await tarjetas().locator("p.font-bold").allTextContents()).slice(0, 6);
const resumen = async () => (await p.locator('section[aria-label="Directorio de clientes"] p[aria-live]').textContent());
await tarjetas().first().waitFor({ timeout: 60000 });
const log = async (t) => console.log(`[${t}]`, await resumen(), "| tarjetas:", await tarjetas().count(), "|", (await nombres()).join(", "));
await log("inicial (12 por página)");
const buscar = p.getByLabel("Buscar cliente por nombre, teléfono o correo");
for (const q of ["pdro", "alavro", "Alvaro", "Maria", "nino", "3001", "@"]) { await buscar.fill(q); await espera(); await log("búsqueda " + q); }
await buscar.fill(""); await espera();
for (const l of ["A", "B", "M", "Ñ", "Z"]) { await p.getByRole("button", { name: new RegExp(`inicial ${l}:`) }).click(); await espera(); await log("letra " + l); }
await p.getByRole("button", { name: /inicial Z:/ }).click(); await espera();
await p.getByRole("switch", { name: "Solo VIP" }).click(); await espera(); await log("VIP");
await p.getByRole("button", { name: /inicial M:/ }).click(); await espera(); await log("VIP + M");
await p.getByRole("button", { name: "Limpiar filtros" }).first().click(); await espera(); await log("limpiar");
await p.getByLabel("Segmento", { exact: true }).selectOption("Frecuente").catch(async () => { const o = await p.getByLabel("Segmento", { exact: true }).locator("option").allTextContents(); console.log("opciones segmento:", o); });
await espera(); await log("segmento Frecuente");
await p.getByRole("button", { name: /Más filtros/ }).click(); await p.getByLabel("Número de visitas").selectOption("11+"); await espera(); await log("segmento+visitas 11+");
await p.getByRole("button", { name: "Limpiar filtros" }).first().click(); await espera();
await p.getByLabel("Clientes por página").selectOption("8"); await espera(); await log("8 por página");
await p.getByRole("button", { name: "Siguiente" }).click(); await espera(); await log("pág 2");
await p.getByLabel("Clientes por página").selectOption("24"); await espera(); await log("24 por página");
await buscar.fill("zzzzqq"); await espera(); console.log("[sin resultados]", await p.getByText("Ningún cliente coincide").count());
await buscar.fill(""); await espera();
// Exportaciones con filtro (usa la sesión del navegador)
for (const f of ["csv", "excel", "pdf"]) {
  const r = await p.request.get(`${BASE}/api/crm/exportar?formato=${f}&letra=${encodeURIComponent("Ñ")}`);
  const b = await r.body();
  console.log("[export]", f, r.status(), r.headers()["content-type"], b.length + " bytes", f === "csv" ? "filas=" + (b.toString().trim().split("\r\n").length - 1) : "");
}
const sinPerm = await (await browser.newContext()).request.get(`${BASE}/api/crm/exportar?formato=csv`);
console.log("[export sin sesión]", sinPerm.status());
await ctx.close();

const tamanos = [["movil375", 375, 812], ["movil390", 390, 844], ["movil430", 430, 932], ["tablet768", 768, 1024], ["portatil1280", 1280, 800], ["escritorio1440", 1440, 900], ["amplio1920", 1920, 1080]];
for (const [n, w, h] of tamanos) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, storageState: estado });
  const pg = await c.newPage();
  await pg.goto(`${BASE}/panel/crm`, { waitUntil: "domcontentloaded" });
  await pg.waitForTimeout(2500);
  if (w >= 768) await pg.locator('section[aria-label="Directorio de clientes"] ul li a').first().waitFor({ timeout: 60000 });
  await pg.waitForTimeout(800);
  const d = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await pg.screenshot({ path: `docs/responsive/capturas/crm-dir_${n}.png`, fullPage: false });
  console.log("[captura]", n, `${w}x${h}`, "scrollHorizontal=" + d);
  await c.close();
}
await browser.close();
