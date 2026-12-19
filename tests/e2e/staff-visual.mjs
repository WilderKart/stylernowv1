// Verificación visual del módulo Staff con distintas cantidades de profesionales (solo entorno local con datos de prueba).
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
const BASE = "http://localhost:3100";
const sql = (q) => execSync(`docker exec -i supabase_db_sn-mppoc psql -U postgres -At -c "${q}"`, { encoding: "utf8" }).trim();
const NEG = "(select id from negocio where slug='poc-barberia-a')";
function dejarVisibles(n) {
  sql(`update vinculo_staff_negocio set estado='ACTIVO' where negocio_id=${NEG}`);
  if (n < 20) sql(`update vinculo_staff_negocio set estado='RETIRADO' where id in (select id from vinculo_staff_negocio where negocio_id=${NEG} order by created_at, id offset ${n})`);
}
const browser = await chromium.launch();
const c0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const p0 = await c0.newPage();
await p0.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }); await p0.waitForTimeout(9000);
await p0.locator('input[name="email"]').pressSequentially("dueno-a@poc.test", { delay: 15 });
await p0.locator('input[name="password"]').pressSequentially("Poc#Passw0rd!2026", { delay: 15 });
for (let i = 0; i < 30; i++) { const v = await p0.evaluate(() => document.querySelector('[name="cf-turnstile-response"]')?.value?.length ?? 0); if (v > 0) break; await p0.waitForTimeout(1000); }
await p0.keyboard.press("Enter"); await p0.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 });
const estado = await c0.storageState();
const cantidades = (process.env.CANT ?? "1,2,4,8,9,12,16,20").split(",").map(Number);
const tamanos = (process.env.TAM ?? "1280x800,1440x900,1600x900,1920x1080").split(",").map((t) => t.split("x").map(Number));
try {
  for (const n of cantidades) {
    dejarVisibles(n);
    for (const [w, h] of tamanos) {
      const c = await browser.newContext({ viewport: { width: w, height: h }, storageState: estado });
      const p = await c.newPage();
      await p.goto(`${BASE}/panel/staff`, { waitUntil: "domcontentloaded" });
      await p.locator('section[aria-label="Equipo de profesionales"] article').first().waitFor({ timeout: 90000 });
      await p.getByRole("button", { name: "Aceptar" }).click().catch(() => {});
      await p.waitForTimeout(1200);
      const info = await p.evaluate(() => {
        const arts = [...document.querySelectorAll('section[aria-label="Equipo de profesionales"] article')];
        const xs = new Set(arts.map((a) => Math.round(a.getBoundingClientRect().left)));
        const alturas = new Map();
        arts.forEach((a) => { const t = Math.round(a.getBoundingClientRect().top); alturas.set(t, [...(alturas.get(t) ?? []), Math.round(a.getBoundingClientRect().height)]); });
        const desiguales = [...alturas.values()].filter((l) => new Set(l).size > 1).length;
        const recortes = arts.filter((a) => a.scrollWidth > a.clientWidth + 1).length;
        return { tarjetas: arts.length, columnas: xs.size, anchoTarjeta: Math.round(arts[0].getBoundingClientRect().width), filasConAlturaDistinta: desiguales, desbordeTarjeta: recortes, scrollH: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      console.log(`n=${n} ${w}x${h}`, JSON.stringify(info));
      await p.screenshot({ path: `docs/responsive/capturas/staff_n${n}_${w}x${h}.png`, fullPage: n >= 9 });
      await c.close();
    }
  }
} finally { dejarVisibles(20); await browser.close(); }
