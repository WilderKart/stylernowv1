import { execFileSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { iniciarSesion, test } from "./fixtures";

/**
 * WhatsApp MANUAL (wa.me) de punta a punta en el navegador, contra la base LOCAL.
 * Datos: dos citas confirmadas para mañana en el negocio E2E (cliente con teléfono y profesional; cliente SIN teléfono y sin profesional).
 * La ventana de wa.me se intercepta: no se sale a internet ni se abre WhatsApp. Lo que se verifica es la URL con la que se abriría.
 */

const DUENO = "e2e-dueno@stylernow.test";
const STAFF = "e2e-staff@stylernow.test";
const CLIENTE = "e2e-cliente@stylernow.test";

const NEGOCIO_E2E = "10000000-0000-4000-8000-000000000010";

// Cada prueba SIEMBRA sus propios datos con fechas relativas al día en que corre (mañana, en hora de Bogotá), y parte sin registros de contacto ni
// contadores de intentos de login. Solo la base LOCAL de pruebas: son datos de la propia prueba.
const SEMILLA_SQL = `
  -- Las columnas de token en '' (no NULL): con NULL, auth.admin.listUsers de GoTrue falla y rompe tools/preparar-e2e.mjs.
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
                          confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('10000000-0000-4000-8000-0000000000a9','00000000-0000-0000-0000-000000000000','authenticated','authenticated','e2e-sintel@stylernow.test','x', now(), now(), now(), '{"provider":"email","providers":["email"]}','{}',
          '', '', '', '', '', '', '', '')
  on conflict (id) do nothing;
  insert into public.perfil (id, nombre, email, telefono, pais, consentimiento_datos_at, consentimiento_marketing, es_supersu)
  values ('10000000-0000-4000-8000-0000000000a9','María Sintel','e2e-sintel@stylernow.test',null,'CO',now(),false,false)
  on conflict (id) do update set nombre = excluded.nombre, telefono = null;
  delete from public.contacto_cliente_manual where negocio_id = '${NEGOCIO_E2E}';
  delete from public.plantilla_whatsapp_manual where negocio_id = '${NEGOCIO_E2E}';
  delete from public.limite_tasa_evento where clave like 'login-ip:%';
  delete from public.intento_auth where email like '%@stylernow.test';
  delete from public.reserva where negocio_id = '${NEGOCIO_E2E}' and idempotency_key in ('e2e-wa-1','e2e-wa-2');
  with d as (select (now() at time zone 'America/Bogota')::date + 1 as dia),
  r1 as (insert into public.reserva (cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena, idempotency_key)
         select '10000000-0000-4000-8000-000000000001', '${NEGOCIO_E2E}', '10000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000003',
                (dia + time '15:00') at time zone 'America/Bogota', (dia + time '15:30') at time zone 'America/Bogota', 'CONFIRMADA', 28000, 0, 'e2e-wa-1' from d returning id),
  r2 as (insert into public.reserva (cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena, idempotency_key)
         select '10000000-0000-4000-8000-0000000000a9', '${NEGOCIO_E2E}', '10000000-0000-4000-8000-000000000011', null,
                (dia + time '16:00') at time zone 'America/Bogota', (dia + time '16:30') at time zone 'America/Bogota', 'CONFIRMADA', 28000, 0, 'e2e-wa-2' from d returning id)
  insert into public.reserva_servicio (reserva_id, servicio_id, precio_congelado_unitario)
  select id, '7f02ca36-4e43-4468-828b-775d0a95e01a', 28000 from (select id from r1 union all select id from r2) x;
`;

test.beforeEach(() => {
  if (!/127.0.0.1|localhost/.test(process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100")) throw new Error("Solo contra la base local");
  execFileSync("docker", ["exec", "-i", process.env.E2E_DB_CONTAINER || "supabase_db_stylernow", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", SEMILLA_SQL], { stdio: "pipe" });
});

async function bloquearWaMe(page: Page) {
  await page.context().route("https://wa.me/**", (ruta) => ruta.fulfill({ status: 200, contentType: "text/html", body: "<html><body>wa.me simulado</body></html>" }));
}

/** Avisos de la propia aplicación (cookies y notificaciones) que en pantallas pequeñas pueden tapar botones: se descartan como lo haría una persona. */
async function descartarAvisos(page: Page) {
  for (const nombre of ["Solo necesarias", "Ahora no"]) {
    const b = page.getByRole("button", { name: nombre });
    if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => undefined);
  }
}

async function irAPorContactarManana(page: Page) {
  await page.goto("/panel/agenda");
  await descartarAvisos(page);
  await page.getByRole("button", { name: "Por contactar" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByText("E2E cliente").first()).toBeVisible({ timeout: 20_000 });
  // Los avisos de la aplicación (cookies, notificaciones) pueden llegar con retraso y tapar botones en pantallas pequeñas.
  await page.waitForTimeout(1500);
  await descartarAvisos(page);
}

test("dueño: prepara el mensaje, lo edita, abre wa.me y registra el contacto con confirmación", async ({ page }) => {
  test.setTimeout(180_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await irAPorContactarManana(page);

  await expect(page.getByText(/2 de 2 citas pendientes de contacto/)).toBeVisible();
  const fila = page.locator("li", { hasText: "E2E cliente" });
  await fila.getByRole("button", { name: "WhatsApp" }).click();

  // Vista previa con datos reales.
  const texto = page.locator("#mensaje-whatsapp");
  await expect(texto).toHaveValue(/Barbería E2E/, { timeout: 20_000 });
  const original = await texto.inputValue();
  expect(original).toContain("Hola E2E");
  expect(original).toContain("Servicio: Corte clásico");
  expect(original).toMatch(/Hora: 3:00 p\. m\./);
  expect(original).toContain("Dirección: Calle 1 # 2-3, Cali");
  expect(original).not.toMatch(/null|undefined|NaN|\{|\}/);

  // El negocio puede editarlo antes de abrir WhatsApp.
  await texto.fill(`${original}\nSaludos desde la prueba ✨ 100% & más`);
  const editado = await texto.inputValue();

  // Todavía NO hay ningún registro: abrir WhatsApp no registra nada por sí solo.
  await expect(page.getByText("Historial de este cliente")).toHaveCount(0);

  const enlace = page.getByRole("link", { name: "Abrir WhatsApp" });
  const href = (await enlace.getAttribute("href")) ?? "";
  expect(href.startsWith("https://wa.me/573001234567?text=")).toBe(true);
  expect(new URL(href).searchParams.get("text")).toBe(editado.trim());
  expect(await enlace.getAttribute("target")).toBe("_blank");
  expect(await enlace.getAttribute("rel")).toContain("noopener");

  const [popup] = await Promise.all([page.context().waitForEvent("page"), enlace.click()]);
  await popup.waitForLoadState("domcontentloaded").catch(() => undefined);
  expect(popup.url().startsWith("https://wa.me/573001234567?text=")).toBe(true);
  await popup.close();

  // Mensajes honestos: se abrió WhatsApp, no se afirma envío, entrega ni lectura.
  await expect(page.getByText(/Abrimos WhatsApp con tu mensaje listo/)).toBeVisible();
  await expect(page.getByText(/fue enviado|se envió correctamente|enviado con éxito|mensaje enviado|entregado a|fue le[ií]do/i)).toHaveCount(0);
  await expect(page.getByText("Historial de este cliente")).toHaveCount(0); // abrir no registra

  // Registro manual: exige confirmación explícita.
  await page.getByRole("button", { name: "Marcar contacto realizado" }).click();
  await expect(page.getByText(/¿Confirmas que ya contactaste a E2E cliente por WhatsApp\? StylerNow no puede verificar si el mensaje se envió/)).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByText("Historial de este cliente")).toHaveCount(0); // cancelar no registra

  await page.getByRole("button", { name: "Marcar contacto realizado" }).click();
  await page.getByRole("button", { name: "Sí, registrar" }).click();
  await expect(page.getByText(/Registro guardado: Contacto realizado/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Historial de este cliente")).toBeVisible();

  // Volver a la lista: la cita pasa a «contacto realizado» y baja el contador de pendientes.
  await page.getByRole("button", { name: "Volver" }).last().click();
  await expect(fila.getByText("Contacto realizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/1 de 2 citas pendientes de contacto/)).toBeVisible();

  // Sin desbordamiento horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

test("dueño: cliente sin teléfono → no se puede abrir WhatsApp y se explica por qué", async ({ page }) => {
  test.setTimeout(120_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await irAPorContactarManana(page);

  const fila = page.locator("li", { hasText: "María Sintel" });
  await expect(fila.getByText("Sin teléfono")).toBeVisible();
  await fila.getByRole("button", { name: "WhatsApp" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /No se puede abrir WhatsApp: El cliente no tiene un teléfono registrado/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Abrir WhatsApp" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Abrir WhatsApp" })).toBeDisabled();
});

test("dueño: el detalle de la reserva en la agenda ofrece WhatsApp", async ({ page }) => {
  test.setTimeout(120_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await page.goto("/panel/agenda");
  await descartarAvisos(page);
  await page.getByRole("button", { name: "Siguiente" }).click();
  // En escritorio la cita está en la cuadrícula; en móvil, en la lista del día (puede requerir elegir el barbero «Todos»).
  const todos = page.getByRole("button", { name: /^Todos/ });
  if (await todos.count()) await todos.first().click().catch(() => undefined);
  // Se elige el elemento VISIBLE: en pantallas anchas la lista móvil (md:hidden) también contiene el nombre.
  await page.locator(":text(\"E2E cliente\"):visible").first().click({ timeout: 20_000 });
  await page.getByRole("button", { name: "WhatsApp con el cliente" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/Te recordamos tu próxima cita/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Recordatorio" })).toHaveAttribute("aria-pressed", "true");
  // Cambiar de tipo prepara otro mensaje con los mismos datos.
  await page.getByRole("button", { name: "Pedir confirmación" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/confirmar tu asistencia/, { timeout: 20_000 });
});

test("dueño: plantillas editables por negocio (guardar, usar, validar variables y restablecer)", async ({ page }) => {
  test.setTimeout(180_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await page.goto("/panel/whatsapp");
  await descartarAvisos(page);
  await expect(page.getByRole("heading", { name: "Plantillas de mensajes" })).toBeVisible();
  // El módulo de la API (cuotas, recargas, campañas) no se muestra en esta fase.
  await expect(page.getByText(/recargas|campañas|cuota mensual/i)).toHaveCount(0);

  const campo = page.locator("#plantilla-RECORDATORIO");
  const tarjeta = page.locator("div", { has: campo }).filter({ hasText: "Recordatorio" }).last();
  await campo.fill("Hola {cliente}, te esperamos en {negocio} a las {hora} ✅ (prueba E2E) {inventada}");
  await tarjeta.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/Variable no reconocida/)).toBeVisible();

  await campo.fill("Hola {cliente}, te esperamos en {negocio} a las {hora} ✅ (prueba E2E)");
  await tarjeta.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Plantilla guardada.")).toBeVisible({ timeout: 20_000 });

  await irAPorContactarManana(page);
  await page.locator("li", { hasText: "E2E cliente" }).getByRole("button", { name: "WhatsApp" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue("Hola E2E, te esperamos en Barbería E2E a las 3:00 p. m. ✅ (prueba E2E)", { timeout: 20_000 });
  await expect(page.getByText("Usa la plantilla de tu negocio.")).toBeVisible();

  // Restablecer a la plantilla por defecto.
  await page.goto("/panel/whatsapp");
  await expect(page.locator("#plantilla-RECORDATORIO")).toHaveValue(/prueba E2E/);
  await page.locator("div", { has: page.locator("#plantilla-RECORDATORIO") }).filter({ hasText: "Recordatorio" }).last().getByRole("button", { name: "Restablecer" }).click();
  await expect(page.getByText("Se restableció la plantilla por defecto.")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#plantilla-RECORDATORIO")).toHaveValue(/Te recordamos tu próxima cita/);
});

test("profesional: solo ve y usa WhatsApp en sus propias citas", async ({ page }) => {
  test.setTimeout(150_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, STAFF, "/staff");
  await page.goto("/staff/agenda").catch(() => undefined); // una redirección del cliente puede interrumpir la navegación (ERR_ABORTED)
  // Un clic antes de la hidratación no cambia el día: se espera la carga y se comprueba que la fecha avanzó.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  await descartarAvisos(page);
  const fecha = page.getByRole("main").getByRole("paragraph").first();
  const hoy = await fecha.textContent();
  await expect(async () => {
    if ((await fecha.textContent()) === hoy) await page.getByRole("button", { name: /Siguiente/ }).click();
    await expect(fecha).not.toHaveText(hoy ?? "", { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByText("E2E cliente").first()).toBeVisible({ timeout: 20_000 });
  // La cita sin profesional asignado no es suya: no debe aparecer.
  await expect(page.getByText("María Sintel")).toHaveCount(0);
  await page.getByRole("button", { name: "WhatsApp" }).first().click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/Barbería E2E/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/573001234567\?text=/);
});

test("cliente: no accede a las plantillas ni al módulo de WhatsApp del negocio", async ({ page }) => {
  await iniciarSesion(page, CLIENTE, "/cuenta");
  await page.goto("/panel/whatsapp", { waitUntil: "domcontentloaded" }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  expect(new URL(page.url()).pathname).not.toBe("/panel/whatsapp");
  await expect(page.getByRole("heading", { name: "Plantillas de mensajes" })).toHaveCount(0);
});

test("accesibilidad básica de las pantallas nuevas (nombres accesibles, etiquetas y objetivos táctiles ≥ 24 px)", async ({ page }) => {
  test.setTimeout(120_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await irAPorContactarManana(page);
  await page.locator("li", { hasText: "E2E cliente" }).getByRole("button", { name: "WhatsApp" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/Barbería E2E/, { timeout: 20_000 });

  const revisar = () =>
    page.evaluate(() => {
      const problemas: string[] = [];
      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      };
      const nombre = (el: Element) => Boolean((el.getAttribute("aria-label") ?? "").trim() || (el.textContent ?? "").trim() || el.getAttribute("title"));
      document.querySelectorAll("button, a[href]").forEach((el) => {
        if (!visible(el)) return;
        if (!nombre(el)) problemas.push(`${el.tagName} sin nombre accesible`);
        const r = (el as HTMLElement).getBoundingClientRect();
        // Un enlace dentro de una frase está exento del tamaño mínimo (WCAG 2.5.8).
        const enTexto = el.tagName === "A" && getComputedStyle(el).display === "inline";
        if (r.height < 24 && !enTexto) problemas.push(`${el.tagName} "${(el.textContent ?? "").trim().slice(0, 25)}" mide ${Math.round(r.height)} px de alto`);
      });
      document.querySelectorAll("textarea, input").forEach((el) => {
        if (!visible(el)) return;
        const i = el as HTMLInputElement;
        if (!(i.labels && i.labels.length) && !el.getAttribute("aria-label")) problemas.push(`${el.tagName.toLowerCase()}#${el.id} sin etiqueta`);
      });
      if (document.documentElement.scrollWidth > window.innerWidth + 1) problemas.push("desbordamiento horizontal");
      return problemas;
    });

  expect(await revisar(), "vista previa del mensaje").toEqual([]);
  await page.goto("/panel/whatsapp");
  await descartarAvisos(page);
  await expect(page.getByRole("heading", { name: "Plantillas de mensajes" })).toBeVisible();
  expect(await revisar(), "plantillas del negocio").toEqual([]);
});

test("dueño: Escape cierra solo la capa de arriba y «Quitar la marca» aplica al registro de hoy", async ({ page }) => {
  test.setTimeout(180_000);
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await irAPorContactarManana(page);
  const abrir = page.locator("li", { hasText: "E2E cliente" }).getByRole("button", { name: "WhatsApp" });
  const dialogo = page.getByRole("dialog", { name: "WhatsApp con E2E cliente" });

  await abrir.click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/Barbería E2E/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Quitar la marca de hoy" })).toHaveCount(0);

  // Con la confirmación abierta, Escape cierra la confirmación y deja el diálogo.
  await page.getByRole("button", { name: "Marcar contacto realizado" }).click();
  await expect(page.getByRole("button", { name: "Sí, registrar" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Sí, registrar" })).toHaveCount(0);
  await expect(dialogo).toBeVisible();

  await page.getByRole("button", { name: "Marcar contacto realizado" }).click();
  await page.getByRole("button", { name: "Sí, registrar" }).click();
  await page.getByRole("button", { name: "Quitar la marca de hoy" }).click();
  await page.getByRole("button", { name: "Quitar", exact: true }).click();
  // El aviso del registro anterior ya decía «Registro guardado: …»: se espera el de ESTE registro y que la confirmación se cierre,
  // si no Escape llega mientras la confirmación sigue abierta (guardando) y cierra solo esa capa, que es lo correcto.
  await expect(page.getByText("Registro guardado: Pendiente de contacto.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Quitar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Quitar la marca de hoy" })).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(dialogo).toHaveCount(0);
});

/** Cita propia para cancelar (pasado mañana, sin anticipo ni pagos), recreada en cada ejecución. Solo base LOCAL. */
function sembrarCitaCancelable() {
  const sql = `
    delete from public.reserva where negocio_id = '${NEGOCIO_E2E}' and idempotency_key = 'e2e-wa-3';
    with r as (
      insert into public.reserva (cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena, idempotency_key)
      select '10000000-0000-4000-8000-000000000001', '${NEGOCIO_E2E}', '10000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000003',
             (d + time '10:00') at time zone 'America/Bogota', (d + time '10:30') at time zone 'America/Bogota', 'CONFIRMADA', 28000, 0, 'e2e-wa-3'
        from (select (now() at time zone 'America/Bogota')::date + 2 as d) x
      returning id)
    insert into public.reserva_servicio (reserva_id, servicio_id, precio_congelado_unitario) select id, '7f02ca36-4e43-4468-828b-775d0a95e01a', 28000 from r;`;
  execFileSync("docker", ["exec", "-i", process.env.E2E_DB_CONTAINER || "supabase_db_stylernow", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { stdio: "pipe" });
}

test("cancelar una reserva y avisar al cliente: abrir WhatsApp no cancela nada; el mensaje dice que ya está cancelada", async ({ page }) => {
  test.setTimeout(180_000);
  sembrarCitaCancelable();
  await bloquearWaMe(page);
  await iniciarSesion(page, DUENO, "/panel");
  await page.goto("/panel/agenda");
  await descartarAvisos(page);
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  const todos = page.getByRole("button", { name: /^Todos/ });
  if (await todos.count()) await todos.first().click().catch(() => undefined);
  await page.locator(':text("E2E cliente"):visible').first().click({ timeout: 20_000 });

  // Antes de cancelar: el mensaje de «Cancelación» es de COORDINACIÓN, no afirma que ya esté cancelada.
  await page.getByRole("button", { name: "WhatsApp con el cliente" }).click();
  await page.getByRole("button", { name: "Cancelación" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/coordinar la cancelación/, { timeout: 20_000 });
  expect(await page.locator("#mensaje-whatsapp").inputValue()).not.toContain("quedó cancelada");
  // Abrir WhatsApp con ese texto no cambia la reserva.
  const [popup] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("link", { name: "Abrir WhatsApp" }).click()]);
  await popup.close();
  await page.getByRole("button", { name: "Volver" }).last().click();
  await expect(page.getByRole("button", { name: "Cancelar reserva" })).toBeEnabled(); // la reserva sigue activa

  // Cancelar de verdad (acción propia de StylerNow) y entonces ofrecer el aviso.
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await page.getByRole("button", { name: /Confirmar cancelaci/ }).click();
  await expect(page.getByText("La reserva quedó cancelada.")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Avisar al cliente por WhatsApp" }).click();
  await expect(page.locator("#mensaje-whatsapp")).toHaveValue(/quedó cancelada/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/573001234567\?text=/);
});
