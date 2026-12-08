import { describe, expect, it, vi } from "vitest";
import { BUCKET_COMPROBANTES, purgarComprobantesVencidos } from "@/lib/pagos-directos/retencion";

function clienteFalso(filas: { pago_id: string; ruta: string | null }[], fallaArchivo: string[] = []) {
  const rpc = vi.fn(async (fn: string) => {
    if (fn === "pago_directo_comprobantes_a_purgar_srv") return { data: filas, error: null };
    return { data: null, error: null };
  });
  const remove = vi.fn(async (rutas: string[]) =>
    fallaArchivo.includes(rutas[0]) ? { data: null, error: { message: "storage caído" } } : { data: rutas, error: null },
  );
  const from = vi.fn(() => ({ remove }));
  return { cliente: { rpc, storage: { from } }, rpc, remove, from };
}

describe("retención de comprobantes (migración 226)", () => {
  it("borra el archivo y solo después marca el pago", async () => {
    const f = clienteFalso([{ pago_id: "p1", ruta: "neg/res/a.png" }]);
    const r = await purgarComprobantesVencidos(f.cliente, 50);
    expect(r).toEqual({ revisados: 1, eliminados: 1, fallidos: 0 });
    expect(f.rpc).toHaveBeenNthCalledWith(1, "pago_directo_comprobantes_a_purgar_srv", { p_limite: 50 });
    expect(f.from).toHaveBeenCalledWith(BUCKET_COMPROBANTES);
    expect(f.remove).toHaveBeenCalledWith(["neg/res/a.png"]);
    expect(f.rpc).toHaveBeenNthCalledWith(2, "pago_directo_marcar_comprobante_eliminado_srv", { p_pago_id: "p1" });
  });

  it("si Storage falla no marca el pago (se reintenta otro día)", async () => {
    const f = clienteFalso([{ pago_id: "p1", ruta: "x/y/z.png" }], ["x/y/z.png"]);
    const r = await purgarComprobantesVencidos(f.cliente);
    expect(r).toEqual({ revisados: 1, eliminados: 0, fallidos: 1 });
    expect(f.rpc).toHaveBeenCalledTimes(1);
  });

  it("ignora filas sin ruta y propaga el error de la consulta", async () => {
    const f = clienteFalso([{ pago_id: "p1", ruta: null }]);
    expect(await purgarComprobantesVencidos(f.cliente)).toEqual({ revisados: 0, eliminados: 0, fallidos: 0 });
    const err = { rpc: async () => ({ data: null, error: { message: "boom" } }), storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) } };
    await expect(purgarComprobantesVencidos(err)).rejects.toThrow("boom");
  });
});
