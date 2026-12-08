import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";
import { iniciarSesion, test } from "./fixtures";

/**
 * «Hoy» en Bogotá en promociones y excepciones de horario, contra la base LOCAL.
 * El reloj del NAVEGADOR se fija a las 11:30 p. m. de Bogotá (en UTC ya es el día siguiente). El reloj del servidor no se altera.
 */

const DUENO = "e2e-dueno@stylernow.test";
const SEDE = "10000000-0000-4000-8000-000000000011";
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const nocheBogota = new Date(`${hoy}T23:30:00-05:00`);

const sql = (sentencia: string) => execFileSync("docker", ["exec", "-i", process.env.E2E_DB_CONTAINER || "supabase_db_stylernow", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sentencia], { stdio: "pipe" });

const SEMILLA = `
  delete from public.limite_tasa_evento where clave like 'login-ip:%';
  delete from public.intento_auth where email like '%@stylernow.test';
  delete from public.sede_horario_excepcion where sede_id = '${SEDE}' and motivo like 'e2e-hoy-%';
  insert into public.sede_horario_excepcion (sede_id, fecha, cerrado, motivo)
  values ('${SEDE}', date '${hoy}', true, 'e2e-hoy-actual'), ('${SEDE}', date '${hoy}' - 1, true, 'e2e-hoy-ayer')
  on conflict (sede_id, fecha) do update set motivo = excluded.motivo, cerrado = true;
`;

test.beforeEach(() => {
  if (!/127.0.0.1|localhost/.test(process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100")) throw new Error("Solo contra la base local");
  sql(SEMILLA);
});

test.afterEach(() => sql(`delete from public.sede_horario_excepcion where sede_id = '${SEDE}' and motivo like 'e2e-hoy-%';`));

test("promoción nueva: «Vigente desde» es hoy en Bogotá aunque en UTC ya sea mañana", async ({ page }, info) => {
  await iniciarSesion(page, DUENO, "/panel");
  await page.clock.setFixedTime(nocheBogota);
  await page.goto("/panel/promociones");
  await page.getByRole("button", { name: "Nueva promoción" }).click();
  await expect(page.getByLabel("Vigente desde")).toHaveValue(hoy);
  await page.screenshot({ path: info.outputPath("promocion.png"), fullPage: true });
});

test("excepciones de horario: muestra la de hoy, oculta la de ayer y el mínimo del selector es hoy", async ({ page }, info) => {
  await iniciarSesion(page, DUENO, "/panel");
  await page.goto("/panel/sedes");
  await page.clock.setFixedTime(nocheBogota);
  // Navegación en el cliente: el formulario se pinta en el navegador, con el reloj fijado.
  await page.locator(`a[href="/panel/sedes/${SEDE}"]`).first().click();
  await expect(page.getByText("e2e-hoy-actual")).toBeVisible();
  await expect(page.getByText("e2e-hoy-ayer")).toHaveCount(0);
  await expect(page.getByLabel("Fecha", { exact: true })).toHaveAttribute("min", hoy);
  await page.getByText("e2e-hoy-actual").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("excepciones.png"), fullPage: true });
});
