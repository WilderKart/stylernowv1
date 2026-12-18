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
