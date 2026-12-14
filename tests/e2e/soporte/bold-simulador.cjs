/**
 * Simulador de la API de Bold SOLO para pruebas E2E locales (se precarga con NODE_OPTIONS=--require en el servidor de Next).
 * Intercepta únicamente https://integrations.api.bold.co; el resto del tráfico pasa tal cual. El estado vive en un archivo
 * (BOLD_SIM_ESTADO) para que la prueba de Playwright pueda "pagar" un enlace sin tocar el proceso del servidor.
 */
const fs = require("node:fs");
const ARCHIVO = process.env.BOLD_SIM_ESTADO;
const original = globalThis.fetch;
const leer = () => { try { return JSON.parse(fs.readFileSync(ARCHIVO, "utf8")); } catch { return { n: 0, links: {} }; } };
const escribir = (e) => fs.writeFileSync(ARCHIVO, JSON.stringify(e));
const json = (status, cuerpo) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

if (ARCHIVO && original) {
  globalThis.fetch = async function (entrada, init) {
    const url = String(entrada && entrada.url ? entrada.url : entrada);
    if (!url.startsWith("https://integrations.api.bold.co")) return original.call(this, entrada, init);
    const ruta = new URL(url).pathname;
    const auth = (init && init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
    if (!/^x-api-key\s+\S+/.test(auth)) return json(401, { errors: [{ message: "unauthorized" }] });
    const estado = leer();
    if (init && init.method === "POST" && ruta === "/online/link/v1") {
      const cuerpo = JSON.parse(init.body);
      estado.n += 1;
      const id = "LNK_E2E" + String(estado.n).padStart(5, "0");
      estado.links[id] = { id, status: "ACTIVE", total: cuerpo.amount.total_amount, currency: cuerpo.amount.currency, is_sandbox: true, creado: Date.now() };
      escribir(estado);
      return json(200, { payload: { payment_link: id, url: "https://checkout.bold.co/payment/" + id }, errors: [] });
    }
    const m = /^\/online\/link\/v1\/(LNK_[A-Za-z0-9_-]+)$/.exec(ruta);
    if (m) {
      const l = estado.links[m[1]];
      if (!l) return json(404, { errors: [{ message: "not found" }] });
      estado.consultas = (estado.consultas || 0) + 1;
      escribir(estado);
      const { creado, ...visible } = l;
      return json(200, { payload: visible, errors: [] });
    }
    return json(404, { errors: [{ message: "ruta no simulada" }] });
  };
}
