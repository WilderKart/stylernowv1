import type { ConfigFacturacion } from "../config";
import type { ProveedorFacturacion } from "../tipos";
import { ProveedorMatias } from "./matias";
import { ProveedorYabi } from "./yabi";

/** Un solo proveedor activo, elegido por el servidor. Sin respaldo automático: duplicaría facturas. */
export function crearProveedor(cfg: Extract<ConfigFacturacion, { activa: true }>): ProveedorFacturacion {
  if (cfg.proveedor === "matias") return new ProveedorMatias(cfg.matias!);
  return new ProveedorYabi(cfg.yabi!);
}
