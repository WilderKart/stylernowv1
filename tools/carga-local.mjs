// Prueba de carga LOCAL, sin dependencias. Solo acepta destinos locales (127.0.0.1, localhost, ::1): nunca apunta a producción.
// Uso: node tools/carga-local.mjs --url http://127.0.0.1:3100 --rutas /,/negocio/e2e-barberia --concurrencia 20 --segundos 30
//      [--salida archivo.json]
import fs from "node:fs";

const HOSTS_LOCALES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function exigirDestinoLocal(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`URL_INVALIDA: ${url}`);
  }
  if (!HOSTS_LOCALES.has(u.hostname)) throw new Error(`DESTINO_NO_LOCAL: ${u.hostname}`);
  return u;
}

export function percentil(ordenados, p) {
  if (ordenados.length === 0) return null;
  const i = Math.min(ordenados.length - 1, Math.max(0, Math.ceil((p / 100) * ordenados.length) - 1));
  return ordenados[i];
}

export function resumir(muestras, segundos) {
  const lat = muestras.map((m) => m.ms).sort((a, b) => a - b);
  const errores = muestras.filter((m) => !m.ok).length;
  const porEstado = {};
  for (const m of muestras) porEstado[m.estado] = (porEstado[m.estado] ?? 0) + 1;
  const r = (x) => (x === null ? null : Math.round(x));
  return {
    peticiones: muestras.length,
    por_segundo: segundos > 0 ? Math.round((muestras.length / segundos) * 10) / 10 : null,
    errores,
    tasa_error: muestras.length ? Math.round((errores / muestras.length) * 10000) / 100 : 0,
    p50_ms: r(percentil(lat, 50)),
    p95_ms: r(percentil(lat, 95)),
    p99_ms: r(percentil(lat, 99)),
    max_ms: r(lat.at(-1) ?? null),
    por_estado: porEstado,
  };
}

async function una(url, timeoutMs) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    await res.arrayBuffer();
    return { ms: performance.now() - t0, estado: res.status, ok: res.status < 400 };
  } catch (e) {
    return { ms: performance.now() - t0, estado: e?.name === "TimeoutError" ? "TIMEOUT" : "ERROR_RED", ok: false };
  }
}

export async function cargar({ url, rutas, concurrencia, segundos, timeoutMs = 15000 }) {
  const base = exigirDestinoLocal(url);
  // Las rutas son relativas al destino local; en Git Bash una «/» suelta puede llegar convertida en ruta de Windows.
  for (const r of rutas) if (!r.startsWith("/") || r.startsWith("//")) throw new Error(`RUTA_INVALIDA: ${r}`);
  const fin = Date.now() + segundos * 1000;
  const porRuta = Object.fromEntries(rutas.map((r) => [r, []]));
  let n = 0;
  async function trabajador() {
    while (Date.now() < fin) {
      const ruta = rutas[n++ % rutas.length];
      porRuta[ruta].push(await una(new URL(ruta, base).toString(), timeoutMs));
    }
  }
  const t0 = Date.now();
  await Promise.all(Array.from({ length: concurrencia }, trabajador));
  const dur = (Date.now() - t0) / 1000;
  const todas = Object.values(porRuta).flat();
  return {
    fecha: new Date().toISOString(),
    destino: base.origin,
    concurrencia,
    segundos: Math.round(dur * 10) / 10,
    total: resumir(todas, dur),
    rutas: Object.fromEntries(Object.entries(porRuta).map(([r, m]) => [r, resumir(m, dur)])),
  };
}

function args(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i].replace(/^--/, "")] = argv[i + 1];
  return a;
}

if (process.argv[1]?.endsWith("carga-local.mjs")) {
  const a = args(process.argv.slice(2));
  const resultado = await cargar({
    url: a.url ?? "http://127.0.0.1:3100",
    rutas: (a.rutas ?? "/").split(","),
    concurrencia: Number(a.concurrencia ?? 10),
    segundos: Number(a.segundos ?? 20),
  });
  const texto = JSON.stringify(resultado, null, 2);
  if (a.salida) fs.writeFileSync(a.salida, texto + "\n");
  console.log(texto);
}
