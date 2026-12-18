import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { createClient } from "@/lib/supabase/server";
import { forbidden } from "next/navigation";
import { listarPagosPorRevisar, obtenerMediosPago } from "./actions";
import { VistaPagos } from "./vista-pagos";

export const metadata = { title: "Pagos directos" };

export default async function PagosPage() {
  // Configurar cuentas: solo el propietario. Verificar pagos: propietario o quien él autorizó (administrador / guardian con permiso).
  const contexto = await verificarAccesoPanel(["BARBERIA", "ADMIN", "GUARDIAN"], "/panel/pagos");
  const esDueno = contexto.rol === "BARBERIA";
  if (!esDueno) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("puede_verificar_pago_directo", {
      p_negocio_id: contexto.negocioId ?? "",
      p_sede_id: contexto.rol === "GUARDIAN" ? (contexto.sedeId ?? undefined) : undefined,
    });
    if (data !== true) forbidden();
  }
  const [medios, pagos] = await Promise.all([esDueno ? obtenerMediosPago() : Promise.resolve(null), listarPagosPorRevisar()]);
  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-8 lg:max-w-6xl 2xl:max-w-[1400px]">
        <VistaPagos
          medios={medios && medios.ok ? medios.data : null}
          errorMedios={medios && !medios.ok ? medios.error : null}
          pagos={pagos.ok ? pagos.data : []}
          errorPagos={pagos.ok ? null : pagos.error}
          puedeConfigurar={esDueno}
          userId={contexto.userId ?? ""}
          negocioId={contexto.negocioId ?? ""}
        />
      </main>
    </div>
  );
}
