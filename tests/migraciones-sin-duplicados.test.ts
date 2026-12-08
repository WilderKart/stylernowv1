import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Punto 10: dos migraciones con la misma versión impiden crear una base desde cero
// (`supabase start` falla con duplicate key en schema_migrations).
describe("migraciones", () => {
  it("no hay dos archivos .sql con la misma versión", () => {
    const archivos = readdirSync(path.join(__dirname, "..", "supabase", "migrations")).filter((f) => f.endsWith(".sql"));
    const versiones = archivos.map((f) => f.split("_")[0]);
    const repetidas = versiones.filter((v, i) => versiones.indexOf(v) !== i);
    expect(repetidas).toEqual([]);
  });
});
