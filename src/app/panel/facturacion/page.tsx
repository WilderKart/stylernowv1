import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { createClient } from "@/lib/supabase/server";
import { reconciliarPendientesDeNegocio } from "@/lib/pagos/bold/servicio";
import { listarDocumentosFiscales } from "./actions";
import { VistaFacturacion } from "./vista";

export const metadata = { title: "Facturación electrónica" };
export const dynamic = "force-dynamic";

export default async function FacturacionPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/facturacion");
  const negocioId = contexto.negocioId!;
  const { q } = await searchParams;
  // Al volver de Bold (o por PSE, sin modal) se confirma contra Bold el pago pendiente de este negocio antes de leer el estado.
  await reconciliarPendientesDeNegocio(negocioId);
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const [perfil, adicional, docs, ventas, sedesR, vincR] = await Promise.all([
    db.from("fe_perfil_tributario").select("*").eq("negocio_id", negocioId).maybeSingle(),
    db.from("fe_adicional").select("estado,precio_mensual,activo_hasta").eq("negocio_id", negocioId).maybeSingle(),
    listarDocumentosFiscales(q),
    // Ventas cobradas sin comprobante decidido (para retomar el modal cerrado).
    db.from("reserva").select("id,hora_inicio,monto_total").eq("negocio_id", negocioId).eq("estado", "COMPLETADA").order("hora_inicio", { ascending: false }).limit(30),
    db.from("sede").select("id,nombre").eq("negocio_id", negocioId).order("nombre"),
    db.from("vinculo_staff_negocio").select("staff_id").eq("negocio_id", negocioId).neq("estado", "RETIRADO"),
  ]);
  const conDoc = new Set(((docs.ok ? docs.data : []) as Array<{ reserva_id: string }>).map((d) => d.reserva_id));
  const staffIds = ((vincR.data ?? []) as Array<{ staff_id: string }>).map((v) => v.staff_id);
  const { data: staffRows } = staffIds.length ? await db.from("staff").select("usuario_id,nombre").in("usuario_id", staffIds) : { data: [] };
  const profesionales = ((staffRows ?? []) as Array<{ usuario_id: string; nombre: string }>).map((x) => ({ id: x.usuario_id, nombre: x.nombre }));
  const pendientes = ((ventas.data ?? []) as Array<{ id: string; hora_inicio: string; monto_total: number }>).filter((v) => !conDoc.has(v.id));

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl lg:max-w-6xl 2xl:max-w-[1400px] flex-1 px-5 py-8 sm:px-10">
        <VistaFacturacion
          negocioId={negocioId}
          esDueno={contexto.rol === "BARBERIA"}
          perfil={perfil.data ?? null}
          adicional={adicional.data ?? null}
          documentos={docs.ok ? docs.data : []}
          pendientes={adicional.data?.estado === "ACTIVO" ? pendientes : []}
          busqueda={q ?? ""}
          sedes={(sedesR.data ?? []) as Array<{ id: string; nombre: string }>}
          profesionales={profesionales}
        />
      </main>
    </div>
  );
}
