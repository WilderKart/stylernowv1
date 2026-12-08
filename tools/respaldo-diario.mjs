// Respaldo diario de producción: cifra, guarda fuera del equipo (carpeta sincronizada de Google Drive),
// verifica el archivo recién creado y aplica la retención.
//
// Reglas (punto 1 del programa de cierre):
// - La clave (BACKUP_CIFRADO_CLAVE) y la conexión (DATABASE_URL) se leen SOLO de variables de entorno
//   cargadas en el momento desde el gestor de contraseñas. Nunca de .env.local ni de un archivo junto al respaldo.
// - El destino (BACKUP_DESTINO) debe estar fuera del repositorio y no puede contener nada que parezca una clave.
// - Nunca se imprime la clave ni la cadena de conexión.
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { descifrarArchivo, verificarIntegridad } from "./backup-supabase.mjs";

const RAIZ_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PATRON_RESPALDO = /^backup-.+\.sql\.enc$/;
const PATRON_CLAVE = /(clave|key|secret|secreto|password|contrase|\.pem$|\.env)/i;

export function leerSoloEntorno(nombre, entorno = process.env) {
  const valor = entorno[nombre];
  if (!valor || !valor.trim()) throw new Error(`FALTA_VARIABLE: ${nombre}`);
  return valor.trim();
}

export function validarDestino(destino, raizRepo = RAIZ_REPO) {
  if (!destino) throw new Error("FALTA_VARIABLE: BACKUP_DESTINO");
  const absoluto = path.resolve(destino);
  const relativo = path.relative(path.resolve(raizRepo), absoluto);
  if (!relativo.startsWith("..") && !path.isAbsolute(relativo)) {
    throw new Error("DESTINO_DENTRO_DEL_REPOSITORIO");
  }
  if (existsSync(absoluto)) {
    const sospechosos = readdirSync(absoluto).filter((nombre) => PATRON_CLAVE.test(nombre));
    if (sospechosos.length > 0) throw new Error("DESTINO_CONTIENE_POSIBLE_CLAVE");
  }
  return absoluto;
}

export function listarRespaldos(destino) {
  if (!existsSync(destino)) return [];
  return readdirSync(destino)
    .filter((nombre) => PATRON_RESPALDO.test(nombre))
    .sort();
}

export function verificarRespaldo(destino, archivo, clave) {
  const ruta = path.join(destino, archivo);
  const manifiesto = JSON.parse(readFileSync(`${ruta}.json`, "utf8"));
  verificarIntegridad(ruta, manifiesto);
  const sql = descifrarArchivo(ruta, clave);
  if (!/CREATE TABLE/i.test(sql) || !/^COPY /m.test(sql)) throw new Error("RESPALDO_SIN_ESQUEMA_O_DATOS");
  return {
    archivo,
    bytes: manifiesto.bytes,
    sha256: manifiesto.sha256,
    conteos: manifiesto.conteos ?? null,
  };
}

export function aplicarRetencion(destino, dias, ahora = Date.now()) {
  if (!Number.isInteger(dias) || dias < 7) throw new Error("RETENCION_INVALIDA: mínimo 7 días");
  const respaldos = listarRespaldos(destino);
  const limite = ahora - dias * 24 * 60 * 60 * 1000;
  const borrados = [];
  // Siempre se conservan los 7 más recientes aunque sean viejos (por si el respaldo falló varios días seguidos).
  for (const archivo of respaldos.slice(0, Math.max(0, respaldos.length - 7))) {
    const ruta = path.join(destino, archivo);
    if (statSync(ruta).mtimeMs < limite) {
      rmSync(ruta, { force: true });
      rmSync(`${ruta}.json`, { force: true });
      borrados.push(archivo);
    }
  }
  return borrados;
}

function registrar(destino, linea) {
  appendFileSync(path.join(destino, "registro_respaldos.log"), `${new Date().toISOString()} ${linea}\n`);
}

async function main() {
  const destino = validarDestino(leerSoloEntorno("BACKUP_DESTINO"));
  const clave = leerSoloEntorno("BACKUP_CIFRADO_CLAVE");
  leerSoloEntorno("DATABASE_URL");
  const dias = Number.parseInt(process.env.BACKUP_RETENCION_DIAS ?? "30", 10);
  const antes = new Set(listarRespaldos(destino));

  const resultado = spawnSync(process.execPath, [path.join(RAIZ_REPO, "tools", "backup-supabase.mjs"), destino], {
    cwd: RAIZ_REPO,
    env: process.env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (resultado.status !== 0) {
    registrar(destino, "FALLO generación");
    throw new Error("RESPALDO_FALLO");
  }

  const nuevos = listarRespaldos(destino).filter((archivo) => !antes.has(archivo));
  if (nuevos.length !== 1) {
    registrar(destino, "FALLO no se encontró el archivo nuevo");
    throw new Error("RESPALDO_NO_ENCONTRADO");
  }
  const verificado = verificarRespaldo(destino, nuevos[0], clave);
  const borrados = aplicarRetencion(destino, dias);
  registrar(
    destino,
    `OK ${verificado.archivo} bytes=${verificado.bytes} sha256=${verificado.sha256} conteos=${JSON.stringify(verificado.conteos)} retirados=${borrados.length}`,
  );
  console.log(`OK respaldo verificado: ${verificado.archivo} (${verificado.bytes} bytes); retirados por retención: ${borrados.length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
