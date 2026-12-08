import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cifrarTexto } from "../tools/backup-supabase.mjs";
import {
  aplicarRetencion,
  leerSoloEntorno,
  listarRespaldos,
  validarDestino,
  verificarRespaldo,
} from "../tools/respaldo-diario.mjs";

const CLAVE = "clave-de-prueba-respaldo-diario-123456";
const temporales: string[] = [];
const carpeta = () => {
  const ruta = mkdtempSync(path.join(tmpdir(), "sn-respaldo-diario-"));
  temporales.push(ruta);
  return ruta;
};

afterEach(() => {
  while (temporales.length) rmSync(temporales.pop()!, { recursive: true, force: true });
});

function escribirRespaldo(destino: string, nombre: string, texto: string) {
  const cifrado = cifrarTexto(texto, CLAVE);
  const ruta = path.join(destino, nombre);
  writeFileSync(ruta, cifrado);
  writeFileSync(
    `${ruta}.json`,
    JSON.stringify({ archivo: nombre, bytes: cifrado.length, sha256: createHash("sha256").update(cifrado).digest("hex"), conteos: { usuarios: 1 } }),
  );
  return ruta;
}

const DUMP = "CREATE TABLE public.demo (id int);\nCOPY public.demo (id) FROM stdin;\n1\n\\.\n";

describe("respaldo diario · reglas de la clave y el destino", () => {
  it("lee la clave solo del entorno, nunca de archivos", () => {
    expect(() => leerSoloEntorno("BACKUP_CIFRADO_CLAVE", {} as NodeJS.ProcessEnv)).toThrow("FALTA_VARIABLE");
    expect(leerSoloEntorno("BACKUP_CIFRADO_CLAVE", { BACKUP_CIFRADO_CLAVE: " abc " } as unknown as NodeJS.ProcessEnv)).toBe("abc");
  });

  it("rechaza un destino dentro del repositorio", () => {
    const repo = carpeta();
    expect(() => validarDestino(path.join(repo, "respaldos"), repo)).toThrow("DESTINO_DENTRO_DEL_REPOSITORIO");
    expect(() => validarDestino(repo, repo)).toThrow("DESTINO_DENTRO_DEL_REPOSITORIO");
  });

  it("rechaza un destino que contiene algo con aspecto de clave", () => {
    const repo = carpeta();
    const destino = carpeta();
    writeFileSync(path.join(destino, "clave.txt"), "x");
    expect(() => validarDestino(destino, repo)).toThrow("DESTINO_CONTIENE_POSIBLE_CLAVE");
  });

  it("acepta un destino externo limpio", () => {
    const repo = carpeta();
    const destino = carpeta();
    expect(validarDestino(destino, repo)).toBe(path.resolve(destino));
  });
});

describe("respaldo diario · verificación y retención", () => {
  it("verifica integridad y contenido del respaldo recién creado", () => {
    const destino = carpeta();
    escribirRespaldo(destino, "backup-2026-12-08T00-00-00-000Z.sql.enc", DUMP);
    const r = verificarRespaldo(destino, "backup-2026-12-08T00-00-00-000Z.sql.enc", CLAVE);
    expect(r.conteos).toEqual({ usuarios: 1 });
  });

  it("falla con la clave equivocada o un archivo alterado", () => {
    const destino = carpeta();
    const ruta = escribirRespaldo(destino, "backup-a.sql.enc", DUMP);
    expect(() => verificarRespaldo(destino, "backup-a.sql.enc", "otra-clave-distinta-123456")).toThrow();
    writeFileSync(ruta, Buffer.from("SNBK1-alterado"));
    expect(() => verificarRespaldo(destino, "backup-a.sql.enc", CLAVE)).toThrow("MANIFIESTO_INVALIDO");
  });

  it("falla si el respaldo no trae esquema y datos", () => {
    const destino = carpeta();
    escribirRespaldo(destino, "backup-vacio.sql.enc", "-- vacío\n");
    expect(() => verificarRespaldo(destino, "backup-vacio.sql.enc", CLAVE)).toThrow("RESPALDO_SIN_ESQUEMA_O_DATOS");
  });

  it("borra solo los vencidos y conserva siempre los 7 más recientes", () => {
    const destino = carpeta();
    const ahora = Date.UTC(2026, 11, 8);
    for (let i = 0; i < 10; i++) {
      const ruta = escribirRespaldo(destino, `backup-2026-10-${String(i + 10).padStart(2, "0")}.sql.enc`, DUMP);
      const viejo = new Date(ahora - (60 - i) * 86_400_000);
      utimesSync(ruta, viejo, viejo);
    }
    const borrados = aplicarRetencion(destino, 30, ahora);
    expect(borrados).toHaveLength(3);
    expect(listarRespaldos(destino)).toHaveLength(7);
  });

  it("no acepta retenciones menores a 7 días", () => {
    expect(() => aplicarRetencion(carpeta(), 3)).toThrow("RETENCION_INVALIDA");
  });
});

describe("respaldo · lectura de la salida de la CLI de Supabase", () => {
  it("acepta el formato nuevo { rows } y el antiguo (arreglo)", async () => {
    const { filasDeConsulta } = await import("../tools/backup-supabase.mjs");
    expect(filasDeConsulta({ boundary: "x", rows: [{ a: 1 }] })).toEqual([{ a: 1 }]);
    expect(filasDeConsulta([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(filasDeConsulta({})).toEqual([]);
  });
});
