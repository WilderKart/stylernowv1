import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { listarProductos, listarReservasParaCobrar, obtenerCapacidadesPOS } from "./actions";
import { ListaPOS } from "./lista-pos";

export const metadata = { title: "Caja" };

export default async function POSPage() {
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/pos");

  const negocioId = contexto.negocioId!;
  const sedeId = contexto.rol === "GUARDIAN" ? contexto.sedeId : null;

  const [resReservas, resProductos, resCapacidades] = await Promise.all([
    listarReservasParaCobrar(negocioId, sedeId),
    listarProductos(negocioId),
    obtenerCapacidadesPOS(negocioId),
  ]);
  // Si no se pudo leer, se asume la caja básica (lo más restrictivo); el servidor decide igualmente.
  const capacidades = resCapacidades.ok
    ? resCapacidades.data
    : { posCompleto: false, pagosMixtos: false, devoluciones: false, puntos: false, giftCards: false, propina: true };

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-8 sm:px-10 lg:max-w-6xl 2xl:max-w-[1400px]">
        <ListaPOS
          negocioId={negocioId}
          capacidades={capacidades}
          reservasIniciales={resReservas.ok ? resReservas.data : []}
          productos={resProductos.ok ? resProductos.data.filter((p) => p.estado === "ACTIVO") : []}
          errorInicial={resReservas.ok ? null : resReservas.error}
        />
      </main>
    </div>
  );
}
