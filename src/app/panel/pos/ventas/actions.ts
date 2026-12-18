"use server";

import { createClient } from "@/lib/supabase/server";

/**
 * Historial de ventas y datos para devoluciones. Lecturas con la sesión de la persona (RLS: solo su negocio); la devolución en sí la valida
 * y registra la base (`registrar_devolucion_pos`, migraciones 240 y 243): aquí solo se arman los datos para MOSTRAR la selección.
 */
export interface VentaResumen { id: string; hora_inicio: string; cliente: string | null; total: number; cobrado: number; devuelto: number; documento: { tipo: string; estado: string; numero: string | null } | null }
export interface LineaVenta { clave: string; tipo: "SERVICIO" | "PRODUCTO"; productoId: string | null; descripcion: string; cantidad: number; devueltas: number; precio: number }
export interface DetalleVenta {
  reservaId: string; bruto: number; cobrado: number; devuelto: number; lineas: LineaVenta[];
  factura: { estado: string; numero: string | null } | null; comprobanteInterno: boolean;
  comisiones: Array<{ staff: string; comision: number }>;
}
type R<T> = { ok: true; data: T } | { ok: false; error: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export async function listarVentas(negocioId: string, pagina = 1): Promise<R<{ ventas: VentaResumen[]; hayMas: boolean }>> {
  const supabase = (await createClient()) as Db;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Inicia sesión para continuar." };
  const tam = 25;
  const { data, error } = await supabase.from("reserva").select("id, hora_inicio, monto_total, perfil:cliente_id (nombre)")
    .eq("negocio_id", negocioId).eq("estado", "COMPLETADA").order("hora_inicio", { ascending: false }).range((pagina - 1) * tam, pagina * tam);
  if (error) return { ok: false, error: "No pudimos cargar las ventas." };
  const filas = (data ?? []) as Array<{ id: string; hora_inicio: string; monto_total: number; perfil: { nombre: string } | null }>;
  const ids = filas.slice(0, tam).map((f) => f.id);
  const [pagos, devs, docs] = await Promise.all([
    supabase.from("pago").select("reserva_id, monto").in("reserva_id", ids).eq("tipo", "SALDO").eq("estado", "APROBADO"),
    supabase.from("venta_devolucion").select("reserva_id, monto").in("reserva_id", ids),
    supabase.from("fe_documento").select("reserva_id, tipo, estado, prefijo, consecutivo, numero_interno").in("reserva_id", ids).in("tipo", ["FACTURA", "COMPROBANTE_INTERNO"]),
  ]);
  const suma = (arr: Array<{ reserva_id: string; monto: number }> | null, id: string) => (arr ?? []).filter((x) => x.reserva_id === id).reduce((a, x) => a + Number(x.monto), 0);
  return {
    ok: true,
    data: {
      hayMas: filas.length > tam,
      ventas: filas.slice(0, tam).map((f) => {
        const d = (docs.data ?? []).find((x: { reserva_id: string }) => x.reserva_id === f.id) as { tipo: string; estado: string; prefijo: string | null; consecutivo: number | null; numero_interno: number | null } | undefined;
        return {
          id: f.id, hora_inicio: f.hora_inicio, cliente: f.perfil?.nombre ?? null, total: Number(f.monto_total),
          cobrado: suma(pagos.data, f.id), devuelto: suma(devs.data, f.id),
          documento: d ? { tipo: d.tipo, estado: d.estado, numero: d.consecutivo ? `${d.prefijo ?? ""}${d.consecutivo}` : d.numero_interno ? `INT-${d.numero_interno}` : null } : null,
        };
      }),
    },
  };
}

export async function detalleVenta(reservaId: string): Promise<R<DetalleVenta>> {
  const supabase = (await createClient()) as Db;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Inicia sesión para continuar." };
  const [srv, prod, pagos, devs, docs, gan] = await Promise.all([
    supabase.from("reserva_servicio").select("servicio_id, precio_congelado_unitario, servicio:servicio_id (nombre)").eq("reserva_id", reservaId),
    supabase.from("venta_producto").select("producto_id, cantidad, precio_unitario, producto:producto_id (nombre)").eq("reserva_id", reservaId),
    supabase.from("pago").select("monto").eq("reserva_id", reservaId).eq("tipo", "SALDO").eq("estado", "APROBADO"),
    supabase.from("venta_devolucion").select("monto, items").eq("reserva_id", reservaId),
    supabase.from("fe_documento").select("tipo, estado, prefijo, consecutivo").eq("reserva_id", reservaId).in("tipo", ["FACTURA", "COMPROBANTE_INTERNO"]),
    supabase.from("staff_ganancia").select("comision, staff:staff_id (nombre)").eq("reserva_id", reservaId),
  ]);
  if (srv.error || prod.error) return { ok: false, error: "No pudimos cargar la venta." };
  const yaDev = new Map<string, number>();
  for (const d of (devs.data ?? []) as Array<{ items: Array<{ producto_id: string; cantidad: number }> }>) for (const i of d.items ?? []) yaDev.set(i.producto_id, (yaDev.get(i.producto_id) ?? 0) + Number(i.cantidad));
  const lineas: LineaVenta[] = [
    ...((srv.data ?? []) as Array<{ servicio_id: string; precio_congelado_unitario: number; servicio: { nombre: string } | null }>).map((s) => ({
      clave: `S:${s.servicio_id}`, tipo: "SERVICIO" as const, productoId: null, descripcion: s.servicio?.nombre ?? "Servicio", cantidad: 1, devueltas: 0, precio: Number(s.precio_congelado_unitario) })),
    ...((prod.data ?? []) as Array<{ producto_id: string; cantidad: number; precio_unitario: number; producto: { nombre: string } | null }>).map((p) => ({
      clave: `P:${p.producto_id}`, tipo: "PRODUCTO" as const, productoId: p.producto_id, descripcion: p.producto?.nombre ?? "Producto", cantidad: Number(p.cantidad), devueltas: yaDev.get(p.producto_id) ?? 0, precio: Number(p.precio_unitario) })),
  ];
  const f = ((docs.data ?? []) as Array<{ tipo: string; estado: string; prefijo: string | null; consecutivo: number | null }>);
  const fa = f.find((x) => x.tipo === "FACTURA");
  const sum = (a: Array<{ monto: number }> | null) => (a ?? []).reduce((t, x) => t + Number(x.monto), 0);
  return {
    ok: true,
    data: {
      reservaId, lineas, bruto: lineas.reduce((a, l) => a + l.precio * l.cantidad, 0), cobrado: sum(pagos.data), devuelto: sum(devs.data),
      factura: fa ? { estado: fa.estado, numero: fa.consecutivo ? `${fa.prefijo ?? ""}${fa.consecutivo}` : null } : null,
      comprobanteInterno: f.some((x) => x.tipo === "COMPROBANTE_INTERNO"),
      comisiones: ((gan.data ?? []) as Array<{ comision: number; staff: { nombre: string } | null }>).map((g) => ({ staff: g.staff?.nombre ?? "Profesional", comision: Number(g.comision) })),
    },
  };
}
