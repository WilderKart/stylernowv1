import { EncabezadoAdmin } from "@/app/admin/_componentes/encabezado-admin";
import {
  listarAccionesCostoIa,
  listarFuncionesPlanIa,
  listarModelosIa,
  obtenerResumenConsumoIa,
} from "./actions";
import { VistaAiCenter } from "./vista-ai-center";

export const metadata = { title: "AI Center" };

export default async function AdminAiPage() {
  const [acciones, modelos, funciones, resumen] = await Promise.all([
    listarAccionesCostoIa(),
    listarModelosIa(),
    listarFuncionesPlanIa(),
    obtenerResumenConsumoIa(),
  ]);

  return (
    <main className="w-full max-w-5xl min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-10 lg:max-w-6xl 2xl:max-w-[1400px]">
      <EncabezadoAdmin seccion="IA Center" titulo="Motor de" resaltado="IA." />
      <p className="-mt-3 mb-6 max-w-3xl text-[13px] text-text-muted">
        Costos por acción, orden de proveedores y funciones por plan. La venta de créditos de IA está retirada de la oferta.
      </p>
      <VistaAiCenter
        accionesIniciales={acciones.ok ? acciones.data : []}
        modelosIniciales={modelos.ok ? modelos.data : []}
        funcionesIniciales={funciones.ok ? funciones.data : []}
        resumenInicial={resumen.ok ? resumen.data : null}
      />
    </main>
  );
}
