import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { obtenerCapacidadesPOS } from "../actions";
import { listarVentas } from "./actions";
import { ListaVentas } from "./lista-ventas";

export const metadata = { title: "Historial de ventas" };
export const dynamic = "force-dynamic";

export default async function VentasPage() {
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/pos/ventas");
  const negocioId = contexto.negocioId!;
  const [ventas, cap] = await Promise.all([listarVentas(negocioId), obtenerCapacidadesPOS(negocioId)]);
  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl lg:max-w-6xl 2xl:max-w-[1400px] flex-1 px-5 py-8 sm:px-10">
        <ListaVentas negocioId={negocioId} inicial={ventas.ok ? ventas.data.ventas : []} error={ventas.ok ? null : ventas.error} puedeDevolver={cap.ok ? cap.data.devoluciones : false} />
      </main>
    </div>
  );
}
