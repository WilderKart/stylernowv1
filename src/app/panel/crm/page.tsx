import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { listarClientesCRM } from "./actions";
import { DirectorioCRM } from "./directorio-crm";
import { ListaCRM } from "./lista-crm";

export const metadata = { title: "Clientes" };

const LIMITE_PAGINA = 20;

export default async function CRMListaPage() {
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/crm");

  const negocioId = contexto.negocioId!;
  const resListado = await listarClientesCRM({
    negocioId,
    sedeId: contexto.rol === "GUARDIAN" ? contexto.sedeId : undefined,
    limite: LIMITE_PAGINA,
  });

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-8 sm:px-10 lg:max-w-6xl 2xl:max-w-[1400px]">
        <DirectorioCRM puedeExportar={contexto.permisos.exportarClientes} />
        <div className="md:hidden">
        <ListaCRM
          negocioId={negocioId}
          sedeIdFijo={contexto.rol === "GUARDIAN" ? contexto.sedeId : null}
          puedeExportar={contexto.permisos.exportarClientes}
          itemsIniciales={resListado.ok ? resListado.data.items : []}
          totalInicial={resListado.ok ? resListado.data.total : 0}
          errorInicial={resListado.ok ? null : resListado.error}
        />
        </div>
      </main>
    </div>
  );
}
