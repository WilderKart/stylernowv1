import { EmptyState } from "@/components/brutal";
import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { listarDevoluciones } from "./actions";
import { VistaDevoluciones } from "./vista-devoluciones";

export const metadata = { title: "Devoluciones" };

export default async function DevolucionesPage() {
  // La devolución sale de la cuenta de Wompi del negocio: solo su dueño la gestiona.
  const contexto = await verificarAccesoPanel(["BARBERIA"], "/panel/devoluciones");
  const [pendientes, hechas] = await Promise.all([listarDevoluciones("PENDIENTES"), listarDevoluciones("HECHAS")]);

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl lg:max-w-6xl 2xl:max-w-[1400px] flex-1 px-4 py-8 sm:px-8">
        {pendientes.ok && hechas.ok ? (
          <VistaDevoluciones pendientes={pendientes.data} hechas={hechas.data} />
        ) : (
          <EmptyState big="Error" title="No pudimos cargar las devoluciones" hint={pendientes.ok ? (hechas.ok ? "" : hechas.error) : pendientes.error} />
        )}
      </main>
    </div>
  );
}
