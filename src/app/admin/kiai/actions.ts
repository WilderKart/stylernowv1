"use server";

import { requireSuperSU } from "@/lib/auth/require-supersu";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

/** Registra el consumo REAL que reporta KIAI en su factura del mes (conciliación). Solo SuperAdmin; la función SQL lo vuelve a exigir. */
export async function conciliarConsumoKiai(formData: FormData): Promise<void> {
  await requireSuperSU();
  const anio = Number(formData.get("anio")), mes = Number(formData.get("mes")), docs = Number(formData.get("documentos")), valor = Number(formData.get("valor"));
  if (![anio, mes, docs, valor].every(Number.isFinite)) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (await createClient() as any).rpc("fe_conciliacion_registrar", { p_anio: anio, p_mes: mes, p_documentos: docs, p_valor: valor, p_notas: String(formData.get("notas") ?? "").slice(0, 300) || null });
  revalidatePath("/admin/kiai");
}

/** Reconoce o resuelve una alerta. Solo SuperAdmin; la función SQL lo vuelve a exigir. */
export async function gestionarAlertaKiai(formData: FormData): Promise<void> {
  await requireSuperSU();
  const id = String(formData.get("id") ?? "");
  const accion = String(formData.get("accion") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["reconocer", "resolver"].includes(accion)) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (await createClient() as any).rpc(accion === "reconocer" ? "fe_alerta_reconocer" : "fe_alerta_resolver", { p_id: id });
  revalidatePath("/admin/kiai");
}

/** Guarda destinatarios (máx. 10) y umbrales de las alertas. Los correos se validan también en SQL. */
export async function guardarConfigAlertasKiai(formData: FormData): Promise<void> {
  await requireSuperSU();
  const correos = String(formData.get("correos") ?? "").split(/[\s,;]+/).map((c) => c.trim().toLowerCase()).filter(Boolean);
  const horas = Number(formData.get("horas")), pct = Number(formData.get("pct"));
  if (!Number.isFinite(horas) || !Number.isFinite(pct)) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (await createClient() as any).rpc("fe_alertas_config_guardar", { p_correos: correos, p_pendiente_horas: Math.round(horas), p_cercania_pct: pct });
  revalidatePath("/admin/kiai");
}
