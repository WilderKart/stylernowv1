import { createHmac, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { expect, type Page } from "@playwright/test";
import { iniciarSesion, test } from "./fixtures";

/**
 * Pago del plan con Bold de punta a punta en el navegador, contra la base LOCAL y con Bold SIMULADO
 * (tests/e2e/soporte/bold-simulador.cjs, precargado en el servidor). No sale a internet ni usa llaves reales.
 *   E2E_DB_CONTAINER=supabase_db_sn-bold BOLD_SIM_ESTADO=<archivo> E2E_PROD=1 npx playwright test tests/e2e/pagos-bold.spec.ts --project=1440
 */

const DUENO = "e2e-dueno@stylernow.test";
const SUPER = "e2e-superadmin@stylernow.test";
const NEGOCIO = "10000000-0000-4000-8000-000000000010";
const ARCHIVO = process.env.BOLD_SIM_ESTADO ?? "";
const CONTENEDOR = process.env.E2E_DB_CONTAINER || "supabase_db_stylernow";

function sql(consulta: string): string {
  return execFileSync("docker", ["exec", "-i", CONTENEDOR, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", consulta], { encoding: "utf8" }).trim();
}
type Sim = { n: number; consultas?: number; links: Record<string, { id: string; status: string; total: number; currency: string; is_sandbox?: boolean; merchant_id?: string; transaction_id?: string; payment_method?: string }> };
const leerSim = (): Sim => JSON.parse(fs.readFileSync(ARCHIVO, "utf8"));
const escribirSim = (s: Sim) => fs.writeFileSync(ARCHIVO, JSON.stringify(s));
const ultimoEnlace = () => Object.values(leerSim().links).at(-1)!;
function pagarEnSimulador(id: string, extra: object = {}) {
  const s = leerSim();
  s.links[id] = { ...s.links[id], status: "PAID", merchant_id: "MERCH-E2E", transaction_id: `TX-${randomBytes(4).toString("hex")}`, payment_method: "PSE", ...extra };
  escribirSim(s);
}
function firma(cuerpo: string, llave = "") {
  return createHmac("sha256", llave).update(Buffer.from(cuerpo).toString("base64")).digest("hex");
}

test.beforeEach(() => {
  if (!/127.0.0.1|localhost/.test(process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100")) throw new Error("Solo contra la base local");
  if (!ARCHIVO) throw new Error("Falta BOLD_SIM_ESTADO");
  escribirSim({ n: leerSimSeguro().n, links: leerSimSeguro().links });
  // Cobros abiertos de corridas anteriores se cierran; el plan queda a 3 días de renovar (se puede pagar).
  sql(`update public.pago set estado = 'RECHAZADO', procesado_at = coalesce(procesado_at, now()) where negocio_id = '${NEGOCIO}' and tipo = 'SUSCRIPCION' and estado = 'PENDIENTE';
       update public.suscripcion set estado = 'ACTIVA', plan_codigo = 'STUDIO', ciclo = 'MENSUAL', fecha_proximo_cobro = now() + interval '3 days', activacion_manual = false where negocio_id = '${NEGOCIO}';
       update public.facturacion_control set pausada = true;`);
});
function leerSimSeguro(): Sim {
  try { return leerSim(); } catch { return { n: 0, links: {} }; }
}

async function abrirPlan(page: Page) {
  await iniciarSesion(page, DUENO, "/panel/suscripcion");
  await page.context().route("https://checkout.bold.co/**", (r) => r.fulfill({ contentType: "text/html", body: "<html><body>Checkout de Bold (simulado)</body></html>" }));
}
const botonBold = (page: Page) => page.getByRole("button", { name: /Pagar con Bold/ });

test("pago aprobado: el modal se actualiza solo, el plan se renueva una vez y el sondeo se espacia", async ({ page }) => {
  await abrirPlan(page);
  const fechaAntes = sql(`select fecha_proximo_cobro from public.suscripcion where negocio_id = '${NEGOCIO}'`);
  let sondeos = 0;
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) sondeos += 1; });

  const [popup] = await Promise.all([page.context().waitForEvent("page", { timeout: 45_000 }), botonBold(page).click()]);
  await expect(popup).toHaveURL(/checkout\.bold\.co\/payment\/LNK_E2E/);
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold");
  const enlace = ultimoEnlace();
  expect(sql(`select pasarela || '|' || entorno || '|' || estado from public.pago where negocio_id = '${NEGOCIO}' order by created_at desc limit 1`)).toBe("BOLD|SANDBOX|PENDIENTE");

  // Sin pagar: el sondeo debe ser progresivo (4 s, 4 s, 4 s, 6 s…), no una consulta cada 4 s para siempre.
  sondeos = 0; // se cuenta desde que el modal ya está abierto (sin la acción que creó el cobro)
  await page.waitForTimeout(30_000);
  expect(sondeos, `sondeos en 30 s: ${sondeos}`).toBeGreaterThanOrEqual(3);
  expect(sondeos).toBeLessThanOrEqual(6);

  pagarEnSimulador(enlace.id);
  await expect(page.getByRole("dialog")).toContainText("¡Pago aprobado!", { timeout: 40_000 });
  expect(sql(`select estado || '|' || entorno from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' order by created_at desc limit 1`)).toBe("APROBADO|SANDBOX");
  expect(sql(`select count(*) from public.pago_intento where proveedor = 'BOLD' and pago_id = (select id from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' order by created_at desc limit 1)`)).toBe("1");
  expect(sql(`select (fecha_proximo_cobro > '${fechaAntes}'::timestamptz)::text from public.suscripcion where negocio_id = '${NEGOCIO}'`)).toBe("true");
  expect(sql(`select count(*) from public.libro_movimiento where pago_id in (select id from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' and estado = 'APROBADO') and sentido <> 'INFORMATIVO'`)).toBe("0");
  await page.getByRole("button", { name: "Listo" }).click();
});

test("pago rechazado: el modal lo dice y permite reintentar con un cobro nuevo", async ({ page }) => {
  await abrirPlan(page);
  await botonBold(page).click();
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold", { timeout: 45_000 });
  const primero = ultimoEnlace();
  const s = leerSim();
  s.links[primero.id].status = "REJECTED";
  escribirSim(s);
  await expect(page.getByRole("dialog")).toContainText("El pago no se completó", { timeout: 40_000 });
  expect(sql(`select estado from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' order by created_at desc limit 1`)).toBe("RECHAZADO");
  await page.getByRole("button", { name: "Intentar de nuevo" }).click();
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold");
  expect(ultimoEnlace().id).not.toBe(primero.id);
});

test("dos clics rápidos crean un solo cobro pendiente", async ({ page }) => {
  await abrirPlan(page);
  await botonBold(page).dblclick();
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold");
  expect(sql(`select count(*) from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' and estado = 'PENDIENTE'`)).toBe("1");
});

test("webhook: firma de pruebas válida solo activa si Bold confirma el pago; firma falsa se rechaza", async ({ page, request }) => {
  await abrirPlan(page);
  await botonBold(page).click();
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold", { timeout: 45_000 });
  const enlace = ultimoEnlace();
  const planPagadoAntes = Number(sql(`select count(*) from public.evento_auditoria where negocio_id = '${NEGOCIO}' and accion = 'PLAN_PAGADO'`));
  const cuerpo = JSON.stringify({ id: `evt-${randomBytes(6).toString("hex")}`, type: "SALE_APPROVED", data: { payment_id: "PAY-E2E", merchant_id: "MERCH-E2E", metadata: { reference: enlace.id } } });
  const estado = () => sql(`select estado from public.pago where negocio_id = '${NEGOCIO}' and pasarela = 'BOLD' order by created_at desc limit 1`);

  // Sin firma y con firma de otra llave: 401.
  expect((await request.post("/api/webhooks/bold", { data: cuerpo, headers: { "content-type": "application/json" } })).status()).toBe(401);
  expect((await request.post("/api/webhooks/bold", { data: cuerpo, headers: { "content-type": "application/json", "x-bold-signature": firma(cuerpo, "otra-llave") } })).status()).toBe(401);

  // Firma de pruebas VÁLIDA pero Bold aún dice ACTIVE: se responde 200 y NO se activa nada.
  const cuerpo2 = JSON.stringify({ id: `evt-${randomBytes(6).toString("hex")}`, type: "SALE_APPROVED", data: { payment_id: "PAY-E2E", merchant_id: "MERCH-E2E", metadata: { reference: enlace.id } } });
  const r2 = await request.post("/api/webhooks/bold", { data: cuerpo2, headers: { "content-type": "application/json", "x-bold-signature": firma(cuerpo2) } });
  expect(r2.status()).toBe(200);
  await page.waitForTimeout(3000);
  expect(estado()).toBe("PENDIENTE");

  // Bold pasa a PAID: el mismo tipo de webhook ahora sí activa, y repetirlo no duplica.
  pagarEnSimulador(enlace.id);
  const cuerpo3 = JSON.stringify({ id: `evt-${randomBytes(6).toString("hex")}`, type: "SALE_APPROVED", data: { payment_id: "PAY-E2E", merchant_id: "MERCH-E2E", metadata: { reference: enlace.id } } });
  const cabeceras = { "content-type": "application/json", "x-bold-signature": firma(cuerpo3) };
  expect((await request.post("/api/webhooks/bold", { data: cuerpo3, headers: cabeceras })).status()).toBe(200);
  await expect.poll(estado, { timeout: 20_000 }).toBe("APROBADO");
  const duplicado = await request.post("/api/webhooks/bold", { data: cuerpo3, headers: cabeceras });
  expect(await duplicado.json()).toMatchObject({ duplicado: true });
  expect(sql(`select count(*) from public.evento_auditoria where negocio_id = '${NEGOCIO}' and accion = 'PLAN_PAGADO'`)).toBe(String(planPagadoAntes + 1));
});

test("administración: la consola muestra Bold en Prueba y filtra por proveedor y ambiente", async ({ page }) => {
  await abrirPlan(page);
  await botonBold(page).click();
  await expect(page.getByRole("dialog")).toContainText("Completa el pago en Bold", { timeout: 45_000 });
  await page.context().clearCookies();
  await iniciarSesion(page, SUPER, "/admin/pagos-plataforma");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("proveedor");
  await expect(page.getByText("Prueba").first()).toBeVisible();
  await page.getByRole("link", { name: "Bold", exact: true }).click();
  await expect(page).toHaveURL(/proveedor=BOLD/);
  await expect(page.getByText("Mercado Pago ·")).toHaveCount(0);
  await page.getByRole("link", { name: "Producción", exact: true }).click();
  await expect(page.getByText("No hay cobros con estos filtros.")).toBeVisible();
});

test("aviso en el centro cuando faltan los datos de facturación y lleva a completarlos", async ({ page }) => {
  sql(`update public.facturacion_control set exigir_perfil_antes_de_pagar = true; delete from public.perfil_fiscal_negocio where negocio_id = '${NEGOCIO}';`);
  try {
    const enlacesAntes = sql(`select count(*) from public.pago_bold where negocio_id = '${NEGOCIO}'`);
    await abrirPlan(page);
    await botonBold(page).click();
    const aviso = page.getByRole("alertdialog");
    await expect(aviso).toContainText("faltan tus datos de facturación", { timeout: 30_000 });
    await page.mouse.move(2, 2); // el puntero sobre el aviso pausa la cuenta regresiva
    await expect(aviso).toContainText("Se cierra en");
    await aviso.getByRole("button", { name: "Ir a mis datos de facturación" }).click();
    await expect(aviso).toBeHidden();
    await expect(page.locator("#datos-facturacion")).toBeInViewport();
    // Con X: se cierra sin hacer nada más.
    await botonBold(page).click();
    await expect(aviso).toBeVisible({ timeout: 30_000 });
    await aviso.getByRole("button", { name: "Cerrar aviso" }).click();
    await expect(aviso).toBeHidden();
    expect(sql(`select count(*) from public.pago_bold where negocio_id = '${NEGOCIO}'`)).toBe(enlacesAntes); // sin datos de facturación no se crea ningún enlace
  } finally {
    sql(`update public.facturacion_control set exigir_perfil_antes_de_pagar = false`);
  }
});

test("aviso cuando ya hay un pago abierto con otro medio, y se cierra solo con la cuenta regresiva", async ({ page }) => {
  sql(`insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata) values ('${NEGOCIO}', 'SUSCRIPCION', 48930, 'PENDIENTE', 'MERCADOPAGO', '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}'::jsonb)`);
  await abrirPlan(page);
  await botonBold(page).click();
  const aviso = page.getByRole("alertdialog");
  await expect(aviso).toContainText("Ya tienes un pago abierto con Mercado Pago", { timeout: 30_000 });
  await expect(aviso.getByRole("button", { name: "Continuar con Mercado Pago" })).toBeVisible();
  // Cuenta regresiva: sin mover el puntero sobre el aviso, se cierra solo (12 s).
  await page.mouse.move(2, 2);
  await expect(aviso).toBeHidden({ timeout: 20_000 });
});

test("«Pagar y reactivar» del aviso superior lleva a la selección de plan estando en la misma pantalla", async ({ page }) => {
  sql(`update public.suscripcion set estado = 'REQUIERE_PLAN' where negocio_id = '${NEGOCIO}'`);
  await abrirPlan(page);
  const enlace = page.getByRole("link", { name: "Pagar y reactivar" });
  await expect(enlace).toHaveAttribute("href", /#elegir-plan$/);
  await page.mouse.wheel(0, 3000);
  await enlace.scrollIntoViewIfNeeded().catch(() => {});
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole("link", { name: "Pagar y reactivar" }).first().evaluate((a) => (a as HTMLElement).click());
  await expect(page.locator("#elegir-plan")).toBeInViewport({ timeout: 10_000 });
});
