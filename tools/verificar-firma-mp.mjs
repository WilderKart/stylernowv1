// Verifica OFFLINE si una clave secreta de webhook de Mercado Pago produce la firma (v1) registrada
// en los logs de Vercel (valores por defecto = el evento rechazado del 2026-11-28). No usa la red.
// Uso:  node tools/verificar-firma-mp.mjs        → pide la clave por teclado (no queda en el historial).
// Opcional: MP_SECRET_A_PROBAR en el entorno, o --id/--request-id/--ts/--v1 para otro evento.
import { createHash, createHmac } from "node:crypto";
import { createInterface } from "node:readline";

const arg = (n, def) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const id = arg("id", "46514158392");
const rid = arg("request-id", "d790a7dd-4c5c-47be-86bb-913c2d6d3bf7");
const ts = arg("ts", "1795821711");
const v1 = arg("v1", "d6949449cc0b2528296d91e6e2fd6133ca23af87dcd671af80ef42ba5f664aeb");

let secreto = (process.env.MP_SECRET_A_PROBAR ?? "").trim();
if (!secreto) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  secreto = await new Promise((r) => rl.question("Pega la clave secreta del webhook y pulsa Enter: ", (x) => { rl.close(); r(x.trim().replace(/^["']|["']$/g, "")); }));
}
if (!secreto) { console.error("No escribiste ninguna clave."); process.exit(2); }

console.log("\nHuella de la clave que pegaste:", createHash("sha256").update(secreto).digest("hex").slice(0, 8));
console.log("Huella de la clave que hoy está en Vercel: 2921fac8");
const variantes = {
  "id + request-id + ts (lo normal)": `id:${id.toLowerCase()};request-id:${rid};ts:${ts};`,
  "sin request-id": `id:${id.toLowerCase()};ts:${ts};`,
  "ts en milisegundos": `id:${id.toLowerCase()};request-id:${rid};ts:${ts}000;`,
};
let ok = false;
for (const [nombre, m] of Object.entries(variantes)) {
  const coincide = createHmac("sha256", secreto).update(m).digest("hex") === v1;
  ok ||= coincide;
  console.log(coincide ? "COINCIDE   " : "no coincide", "·", nombre);
}
console.log(ok ? "\nRESULTADO: esta es la clave correcta (la de Vercel hay que cambiarla por esta)." : "\nRESULTADO: esta clave NO firmó ese aviso.");
