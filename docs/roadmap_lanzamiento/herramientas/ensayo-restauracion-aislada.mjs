// Ensayo de restauración de un respaldo cifrado (formato SNBK1 de tools/backup-supabase.mjs) en un Postgres DESECHABLE y SIN RED.
// El texto plano solo vive en memoria y dentro del contenedor, que se elimina al terminar. No imprime datos de ninguna fila.
// Uso (desde la raíz del repositorio):
//   node docs/roadmap_lanzamiento/herramientas/ensayo-restauracion-aislada.mjs <backup.sql.enc> <archivo-clave> <salida.json> [migraciones a reaplicar...]
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { descifrarArchivo, prepararDumpDatos, verificarIntegridad } from "../../../tools/backup-supabase.mjs";

const [archivo, rutaClave, salida, ...migraciones] = process.argv.slice(2);
if (!archivo || !rutaClave || !salida) throw new Error("Uso: ensayo-restauracion-aislada.mjs <backup> <clave> <salida.json> [migraciones]");

const IMAGEN = process.env.IMAGEN_PG ?? "public.ecr.aws/supabase/postgres:17.6.1.134";
const CONTENEDOR = `sn-restauracion-aislada-${process.pid}`;
const BASE = "restauracion";
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function psql(base, sql, { estricto = true, tuplas = false } = {}) {
  const args = ["exec", "-i", CONTENEDOR, "psql", "-U", "supabase_admin", "-d", base, "-q", "-v", `ON_ERROR_STOP=${estricto ? 1 : 0}`];
  if (tuplas) args.push("-At");
  const r = spawnSync("docker", args, { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // Solo la primera línea de cada error: las líneas CONTEXT de un COPY podrían contener datos.
  const errores = (r.stderr ?? "").split("\n").filter((l) => /ERROR:/.test(l)).map((l) => l.replace(/^.*ERROR:\s*/, "").slice(0, 160));
  if (estricto && r.status !== 0) throw new Error(`psql falló: ${errores[0] ?? r.status}`);
  return { salida: (r.stdout ?? "").trim(), errores };
}

/** Filas por tabla contadas en los bloques COPY del volcado: sirve para comprobar que se cargó todo. */
function filasDelVolcado(sql) {
  const filas = {};
  let tabla = null;
  for (const linea of sql.split("\n")) {
    if (tabla) {
      if (linea.replace(/\r$/, "") === "\\.") tabla = null;
      else filas[tabla] += 1;
      continue;
    }
    const m = linea.match(/^COPY "?([a-z_0-9]+)"?\."?([a-z_0-9]+)"? .*FROM stdin;/i);
    if (m) { tabla = `${m[1]}.${m[2]}`; filas[tabla] = 0; }
  }
  return filas;
}

const informe = { fecha: new Date().toISOString(), archivo: path.basename(archivo), imagen: IMAGEN, red: "none" };
const manifiesto = JSON.parse(readFileSync(`${archivo}.json`, "utf8"));
verificarIntegridad(archivo, manifiesto);
informe.integridad = { sha256: manifiesto.sha256, bytes: manifiesto.bytes, coincide: true, creado_en: manifiesto.creado_en };

const clave = readFileSync(rutaClave, "utf8").trim();
const t0 = performance.now();
const volcado = prepararDumpDatos(descifrarArchivo(archivo, clave)).replace(
  "SELECT pg_catalog.set_config('search_path', '', false);",
  "SELECT pg_catalog.set_config('search_path', 'public, extensions, vault', false);",
);
informe.descifrado = { cifrado: "AES-256-GCM con gzip", bytes_texto_plano: Buffer.byteLength(volcado) };
const esperadas = filasDelVolcado(volcado);

try {
  execFileSync("docker", ["run", "-d", "--name", CONTENEDOR, "--network", "none", "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`, IMAGEN], { stdio: "ignore" });
  let listo = 0;
  for (let i = 0; i < 90 && listo < 3; i++) {
    const r = spawnSync("docker", ["exec", CONTENEDOR, "psql", "-U", "supabase_admin", "-d", "postgres", "-h", "127.0.0.1", "-Atc", "select 1"], { encoding: "utf8" });
    listo = r.stdout?.trim() === "1" ? listo + 1 : 0;
    if (listo < 3) await esperar(2000);
  }
  if (listo < 3) {
    const r = spawnSync("docker", ["exec", CONTENEDOR, "psql", "-U", "supabase_admin", "-d", "postgres", "-Atc", "select 1"], { encoding: "utf8" });
    if (r.stdout?.trim() !== "1") throw new Error("El Postgres aislado no arrancó");
  }
  const tArranque = performance.now();
  execFileSync("docker", ["exec", CONTENEDOR, "createdb", "-U", "supabase_admin", "-T", "template0", BASE]);
  psql(BASE, 'create schema if not exists extensions; create schema if not exists vault; create extension if not exists btree_gist with schema public; create extension if not exists pg_trgm with schema public; create extension if not exists pgcrypto with schema extensions; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists supabase_vault with schema vault cascade;');
  const carga = psql(BASE, volcado, { estricto: false });
  const tCarga = performance.now();
  informe.tiempos_segundos = {
    descifrado_y_arranque: +((tArranque - t0) / 1000).toFixed(1),
    carga: +((tCarga - tArranque) / 1000).toFixed(1),
    total: +((tCarga - t0) / 1000).toFixed(1),
  };
  informe.errores_de_carga = Object.entries(carga.errores.reduce((a, e) => ((a[e] = (a[e] ?? 0) + 1), a), {})).map(([mensaje, veces]) => ({ mensaje, veces }));

  const diferencias = [];
  let totalEsperado = 0;
  for (const [tabla, n] of Object.entries(esperadas)) {
    const [esquema, nombre] = tabla.split(".");
    const r = psql(BASE, `select count(*) from "${esquema}"."${nombre}";`, { estricto: false, tuplas: true });
    totalEsperado += n;
    if (Number(r.salida) !== n) diferencias.push({ tabla, volcado: n, restaurado: r.salida === "" ? null : Number(r.salida) });
  }
  informe.datos = { tablas_con_bloque_copy: Object.keys(esperadas).length, filas_en_volcado: totalEsperado, tablas_con_diferencias: diferencias };

  const huella = readFileSync("scripts/respaldo/huella.sql", "utf8").replace(/\r/g, "");
  const leerHuella = () => Object.fromEntries(psql(BASE, huella, { tuplas: true }).salida.split("\n").map((l) => l.split("|")));
  informe.huella_restaurada = leerHuella();

  if (migraciones.length) {
    // El volcado no incluye el esquema `cron` (pg_cron solo se crea en la base `postgres`): sustituto mínimo para poder reaplicar.
    psql(BASE, "create schema if not exists cron; create table if not exists cron.job(jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true); create or replace function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values (a,b,c) returning jobid $$; create or replace function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname=a returning true $$; create or replace function cron.unschedule(a bigint) returns boolean language sql as $$ delete from cron.job where jobid=a returning true $$;");
    informe.sustituto_pg_cron = true;
    const aplicadas = [];
    for (const m of migraciones) {
      const r = psql(BASE, readFileSync(m, "utf8"), { estricto: false });
      aplicadas.push({ archivo: path.basename(m), errores: r.errores.slice(0, 5) });
    }
    informe.migraciones_reaplicadas = aplicadas;
    informe.huella_tras_migraciones = leerHuella();
  }
} finally {
  spawnSync("docker", ["rm", "-f", "-v", CONTENEDOR], { stdio: "ignore" });
  informe.contenedor_eliminado = spawnSync("docker", ["ps", "-aq", "--filter", `name=${CONTENEDOR}`], { encoding: "utf8" }).stdout.trim() === "";
  writeFileSync(salida, `${JSON.stringify(informe, null, 2)}\n`);
}
console.log(JSON.stringify(informe, null, 2));
