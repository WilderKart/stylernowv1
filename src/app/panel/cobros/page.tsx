import { EmptyState } from "@/components/brutal";
import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { listarPagosPorRevisar, obtenerMediosPago } from "../pagos/actions";
import { MediosDirectos } from "./medios-directos";
import { obtenerEstadoWompi } from "./wompi-actions";
import { WompiConfig } from "./wompi-config";

export const metadata = { title: "Cobros en línea" };

export default async function CobrosPage() {
  // La cuenta donde entra el dinero del negocio la decide solo su dueño.
  const contexto = await verificarAccesoPanel(["BARBERIA"], "/panel/cobros");
  const [medios, pagos, wompi] = await Promise.all([obtenerMediosPago(), listarPagosPorRevisar(), obtenerEstadoWompi()]);

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-2xl lg:max-w-6xl 2xl:max-w-[1400px] flex-1 px-4 py-8 sm:px-8">
        {wompi.ok ? <WompiConfig estado={wompi.data} /> : null}
        {wompi.ok ? null : <EmptyState big="Error" title="No pudimos cargar tus cobros" hint={wompi.error} />}
        <MediosDirectos
          medios={medios.ok ? medios.data : null}
          cobraEnLinea={wompi.ok && wompi.data.estado === "ACTIVA"}
          porRevisar={pagos.ok ? pagos.data.length : 0}
        />
      </main>
    </div>
  );
}
