import { resumenPoliticaCompacta } from "@/lib/pagos/sena";
import { createClient } from "@/lib/supabase/server";
import { notFound, redirect } from "next/navigation";
import { PantallaPago } from "./pantalla-pago";
import { RecuperarReserva, type SituacionRecuperacion } from "./recuperar-reserva";
import { obtenerT } from "@/lib/i18n/servidor";
import { vapidPublica } from "@/lib/notificaciones/claves-vapid";
import { consultarEstadoPagoDirecto } from "./actions";
import { importarMediosHeredados, medioParaCliente, type MedioCifradoRpc } from "@/lib/pagos-directos/medios-servidor";
import type { MedioParaCliente } from "@/lib/pagos-directos/medios";

export async function generateMetadata() {
  const t = await obtenerT();
  return { title: t("pago.meta"), robots: { index: false, follow: false } };
}

interface MediosDirectos {
  activo: boolean; medios?: MedioCifradoRpc[]; referencia?: string; saldo_pendiente?: number;
}

export default async function PagoPage(props: PageProps<"/reserva/[id]/pago">) {
  const { id } = await props.params;
  const t = await obtenerT();
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/reserva/${id}/pago`);

  // RLS `reserva_select_cliente` ya limita la fila al dueño de la Reserva.
  const { data: reserva } = await supabase
    .from("reserva")
    .select(
      `id, negocio_id, estado, cancelado_motivo, hora_inicio, monto_total, monto_sena, expira_at,
       negocio:negocio_id (nombre, slug, ventana_reembolso_total_horas, ventana_reembolso_parcial_horas, reembolso_parcial_pct, anticipo_modo),
       sede:sede_id (zona_horaria),
       staff:staff_id (nombre),
       reserva_servicio (servicio:servicio_id (nombre))`
    )
    .eq("id", id)
    .maybeSingle();

  if (!reserva) notFound();

  // Bloqueo vencido (aún figura pendiente) o reserva cancelada SOLO por expirar el bloqueo: no es un callejón. El servidor comprueba la
  // disponibilidad real del turno (migración 205) y la pantalla ofrece continuar, otros horarios o retomar un pago ya reportado.
  const venció = reserva.estado === "PENDIENTE_PAGO" && reserva.expira_at !== null && new Date(reserva.expira_at) < new Date();
  const canceladaPorExpirar = reserva.estado === "CANCELADA" && reserva.cancelado_motivo === "PAGO_EXPIRADO";
  if (venció || canceladaPorExpirar) {
    const { data: diag } = await (supabase as unknown as { rpc: (n: string, a: object) => Promise<{ data: unknown }> }).rpc("reserva_estado_recuperacion", { p_reserva_id: id });
    const d = diag as { situacion?: string; motivo?: string | null } | null;
    if (d?.situacion === "YA_CONFIRMADA") redirect(`/reserva/${id}`);
    if (d?.situacion === "VIGENTE") redirect(`/reserva/${id}/pago`);        // otra pestaña ya lo recuperó: se vuelve a leer
    const n = reserva.negocio as unknown as { nombre: string; slug: string } | null;
    const sedeRec = reserva.sede as unknown as { zona_horaria: string } | null;
    const staffRec = reserva.staff as unknown as { nombre: string } | null;
    return (
      <RecuperarReserva
        situacion={(d?.situacion as SituacionRecuperacion | undefined) ?? "NO_RECUPERABLE"}
        motivo={d?.motivo ?? null}
        resumen={{
          reservaId: reserva.id,
          negocio: n?.nombre ?? "StylerNow",
          slug: n?.slug ?? "",
          servicios: (reserva.reserva_servicio ?? []).map((rs) => (rs.servicio as unknown as { nombre: string } | null)?.nombre ?? t("rv.servicio")).join(" + "),
          profesional: staffRec?.nombre ?? t("pago.profesional_asignado"),
          horaInicio: reserva.hora_inicio,
          zonaHoraria: sedeRec?.zona_horaria ?? "America/Bogota",
          montoTotal: Number(reserva.monto_total),
        }}
      />
    );
  }

  // Una Reserva ya confirmada o cancelada (por otro motivo) no vuelve a la pantalla de cobro.
  if (reserva.estado !== "PENDIENTE_PAGO") redirect(`/reserva/${id}`);
  // Comprobante ya enviado (migración 223): la cita espera la verificación del negocio; no se vuelve a cobrar.
  const { data: reportado } = await supabase
    .from("pago_reserva")
    .select("id")
    .eq("reserva_id", id)
    .eq("metodo", "TRANSFERENCIA_DIRECTA")
    .eq("estado", "REPORTADO")
    .limit(1);
  if (reportado && reportado.length > 0) redirect(`/reserva/${id}`);

  const [estadoPago, clavePush] = await Promise.all([consultarEstadoPagoDirecto(id), vapidPublica()]);
  // Pago en línea (Wompi o Mercado Pago de la barbería, migraciones 244 y 247): se ofrece junto al pago directo; el servidor lo vuelve a verificar al cobrar.
  // (RPC nueva aún sin tipos generados.)
  const { data: conMercadoPago } = await (supabase as unknown as { rpc: (n: string, a: object) => Promise<{ data: unknown }> }).rpc("negocio_proveedor_en_linea", { p_negocio_id: reserva.negocio_id });
  let { data: mediosJson } = await supabase.rpc("medios_pago_para_reserva", { p_reserva_id: id });
  // Negocios con el modelo anterior: se copian cifrados una sola vez y se vuelve a consultar.
  if (((mediosJson as unknown as MediosDirectos | null)?.medios ?? []).length === 0) {
    try {
      if ((await importarMediosHeredados(reserva.negocio_id)) > 0) {
        ({ data: mediosJson } = await supabase.rpc("medios_pago_para_reserva", { p_reserva_id: id }));
      }
    } catch (e) {
      console.error("[pago] importación de medios heredados falló", e instanceof Error ? e.message : "error");
    }
  }
  // La RPC devuelve jsonb (`Json` en los tipos generados): se acota a la forma documentada en la migración 194.
  const medios = mediosJson as unknown as MediosDirectos | null;
  // Los datos sensibles llegan cifrados: se descifran aquí, en el servidor, solo para el cliente dueño de esta reserva.
  const mediosCliente: MedioParaCliente[] = [];
  for (const m of medios?.medios ?? []) {
    let qrUrl: string | null = null;
    if (m.tipo === "QR" && m.qr_path) {
      const { data: firmada } = await supabase.storage.from("pagos-directos").createSignedUrl(m.qr_path, 1800);
      qrUrl = firmada?.signedUrl ?? null;
      if (!qrUrl) console.error("[pago] no se pudo firmar el QR del negocio");
    }
    const v = medioParaCliente(m, qrUrl);
    if (v && (v.tipo !== "QR" || v.qrUrl)) mediosCliente.push(v);
  }

  const negocio = reserva.negocio as unknown as {
    nombre: string;
    slug: string;
    ventana_reembolso_total_horas: number;
    ventana_reembolso_parcial_horas: number;
    reembolso_parcial_pct: number;
    anticipo_modo?: string;
  } | null;
  const sede = reserva.sede as unknown as { zona_horaria: string } | null;
  const staff = reserva.staff as unknown as { nombre: string } | null;
  const servicios = (reserva.reserva_servicio ?? []).map(
    (rs) => (rs.servicio as unknown as { nombre: string } | null)?.nombre ?? t("rv.servicio")
  );

  return (
    <PantallaPago
      volverA={negocio ? `/negocio/${negocio.slug}/reservar` : "/"}
      resumen={{
        reservaId: reserva.id,
        negocio: negocio?.nombre ?? "StylerNow",
        servicios: servicios.join(" + "),
        profesional: staff?.nombre ?? t("pago.profesional_asignado"),
        horaInicio: reserva.hora_inicio,
        zonaHoraria: sede?.zona_horaria ?? "America/Bogota",
        montoTotal: Number(reserva.monto_total),
        montoSena: Number(reserva.monto_sena),
        expiraAt: reserva.expira_at,
        // Solo para mostrar: lo que queda como evidencia lo reconstruye la base de datos
        // (`aceptar_politica_reserva`) con los números del negocio, no este texto.
        politica: negocio ? resumenPoliticaCompacta(negocio) : [],
        // Solo para mostrar el botón; la base lo vuelve a verificar al confirmar.
        anticipoOpcional: negocio?.anticipo_modo === "OPCIONAL",
        cobraConMercadoPago: conMercadoPago === "WOMPI" || conMercadoPago === "MERCADOPAGO",
        proveedorEnLinea: conMercadoPago === "WOMPI" ? "WOMPI" : conMercadoPago === "MERCADOPAGO" ? "MERCADOPAGO" : null,
        negocioId: reserva.negocio_id,
        estadoPago: estadoPago.ok ? estadoPago.estado : null,
        vapidPublica: clavePush,
        saldoPendiente: Number(medios?.saldo_pendiente ?? 0),
        directo: mediosCliente.length > 0 ? { medios: mediosCliente, referencia: medios?.referencia ?? "" } : null,
      }}
    />
  );
}
