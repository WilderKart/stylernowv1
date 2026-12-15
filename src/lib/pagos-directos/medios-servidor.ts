import "server-only";

import { cifrar, descifrar } from "@/lib/pagos/cifrado";
import type { MedioNormalizado, MedioParaCliente, TipoCuenta, TipoLlave, TipoMedio } from "./medios";

/** Columnas de `negocio_medio_pago` listas para insertar/actualizar a partir de un medio ya validado. */
export function filaDeMedio(m: Extract<MedioNormalizado, { ok: true }>) {
  return {
    tipo: m.tipo,
    titular: m.titular,
    llave_tipo: m.llaveTipo,
    entidad: m.entidad,
    cuenta_tipo: m.cuentaTipo,
    identificador_cifrado: m.identificador ? cifrar(m.identificador) : null,
    cuenta_numero_cifrado: m.cuentaNumero ? cifrar(m.cuentaNumero) : null,
    mascara: m.mascara,
    instrucciones: m.instrucciones,
  };
}

/** Forma de cada medio que devuelve la RPC `medios_pago_para_reserva` (datos sensibles aún cifrados). */
export interface MedioCifradoRpc {
  id: string;
  tipo: TipoMedio;
  titular: string | null;
  llave_tipo: TipoLlave | null;
  entidad: string | null;
  cuenta_tipo: TipoCuenta | null;
  identificador_cifrado: string | null;
  cuenta_numero_cifrado: string | null;
  mascara: string | null;
  qr_path: string | null;
  instrucciones: string | null;
}

/**
 * Descifra los medios de UNA reserva del propio cliente (la RPC ya comprobó que la reserva es suya). Si un dato no se
 * puede descifrar (clave rotada o dato alterado) ese medio se omite: el cliente nunca recibe texto roto ni cifrado.
 */
export function medioParaCliente(m: MedioCifradoRpc, qrUrl: string | null): MedioParaCliente | null {
  try {
    const dato = m.tipo === "CUENTA_BANCARIA" ? (m.cuenta_numero_cifrado ? descifrar(m.cuenta_numero_cifrado) : null) : m.identificador_cifrado ? descifrar(m.identificador_cifrado) : null;
    if (m.tipo !== "QR" && !dato) return null;
    return {
      id: m.id,
      tipo: m.tipo,
      titular: m.titular,
      llaveTipo: m.llave_tipo,
      entidad: m.entidad,
      cuentaTipo: m.cuenta_tipo,
      dato,
      qrUrl,
      instrucciones: m.instrucciones,
      mascara: m.mascara ?? "",
    };
  } catch (e) {
    console.error("[medios-pago] no se pudo descifrar un medio", m.id, e instanceof Error ? e.message : "error");
    return null;
  }
}

/**
 * Copia, UNA sola vez por negocio, los medios del modelo anterior (`negocio_medio_pago_directo`: Bre-B, Nequi, Daviplata,
 * enlace y QR en texto plano) a `negocio_medio_pago` ya cifrados con la clave del servidor. Solo actúa si el negocio aún no
 * tiene ningún medio nuevo y el interruptor antiguo está activo; después deja el antiguo apagado. Idempotente y seguro de
 * llamar en cada carga: sin trabajo pendiente cuesta una sola consulta.
 */
export async function importarMediosHeredados(negocioId: string): Promise<number> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const { normalizarMedio } = await import("./medios");
  const admin = createAdminClient();
  const { count } = await admin.from("negocio_medio_pago").select("id", { count: "exact", head: true }).eq("negocio_id", negocioId);
  if ((count ?? 0) > 0) return 0;
  const { data: l } = await admin
    .from("negocio_medio_pago_directo")
    .select("activo, llave_breb, nequi, daviplata, link_pago, qr_path, instrucciones")
    .eq("negocio_id", negocioId)
    .maybeSingle();
  if (!l || !l.activo) return 0;

  const entradas: Array<Parameters<typeof normalizarMedio>[0]> = [];
  const instrucciones = l.instrucciones ?? undefined;
  if (l.nequi) entradas.push({ tipo: "NEQUI", valor: l.nequi, instrucciones });
  if (l.daviplata) entradas.push({ tipo: "DAVIPLATA", valor: l.daviplata, instrucciones });
  if (l.llave_breb) {
    const v = l.llave_breb.trim();
    const llaveTipo = /^\+?\d[\d\s-]{9,}$/.test(v) ? "CELULAR" : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? "CORREO" : "ALFANUMERICA";
    entradas.push({ tipo: "LLAVE", llaveTipo, valor: v, instrucciones });
  }
  if (l.link_pago) entradas.push({ tipo: "LINK", valor: l.link_pago, instrucciones });
  if (l.qr_path) entradas.push({ tipo: "QR", instrucciones });

  let orden = 0;
  let creados = 0;
  for (const e of entradas) {
    const n = normalizarMedio(e);
    if (!n.ok) {
      console.error("[medios-pago] medio heredado omitido por formato", negocioId, e.tipo);
      continue;
    }
    const { error } = await admin.from("negocio_medio_pago").insert({
      negocio_id: negocioId,
      ...filaDeMedio(n),
      qr_path: e.tipo === "QR" ? l.qr_path : null,
      activo: true,
      orden: orden++,
    });
    if (error) console.error("[medios-pago] no se pudo importar un medio heredado", negocioId, e.tipo, error.code);
    else creados++;
  }
  // El interruptor antiguo se apaga solo si ya existe al menos un medio nuevo activo: nunca se deja al negocio sin cobro.
  if (creados > 0) await admin.from("negocio_medio_pago_directo").update({ activo: false }).eq("negocio_id", negocioId);
  return creados;
}
