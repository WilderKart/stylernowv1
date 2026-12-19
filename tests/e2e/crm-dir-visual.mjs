import { chromium } from "@playwright/test";
const BASE = "http://localhost:3100";
const browser = await chromium.launch();
const c0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const p0 = await c0.newPage();
await p0.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }); await p0.waitForTimeout(9000);
await p0.locator('input[name="email"]').pressSequentially("dueno-a@poc.test", { delay: 15 });
await p0.locator('input[name="password"]').pressSequentially("Poc#Passw0rd!2026", { delay: 15 });
for (let i = 0; i < 30; i++) { const v = await p0.evaluate(() => document.querySelector('[name="cf-turnstile-response"]')?.value?.length ?? 0); if (v > 0) break; await p0.waitForTimeout(1000); }
await p0.keyboard.press("Enter"); await p0.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 });
const estado = await c0.storageState();
const S = 'section[aria-label="Directorio de clientes"]';
for (const [n, w, h] of [["tablet768",768,1024],["portatil1280",1280,800],["escritorio1440",1440,900],["amplio1920",1920,1080]]) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, storageState: estado });
  const p = await c.newPage();
  await p.goto(`${BASE}/panel/crm`);
  await p.locator(`${S} ul li a`).first().waitFor({ timeout: 90000 });
  await p.getByRole("button", { name: "Aceptar" }).click().catch(() => {});
  await p.locator('[aria-label="Buscar cliente por nombre, teléfono o correo"]').fill("A");
  await p.waitForTimeout(1500);
  await p.getByLabel("Clientes por página").selectOption("8");
  await p.waitForTimeout(1500);
  console.log(n, "scrollH=", await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
  await p.screenshot({ path: `docs/responsive/capturas/crm-dir2_${n}.png` });
  await c.close();
}
await browser.close();
