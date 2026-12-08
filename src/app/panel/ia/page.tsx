import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import {
  listarConsumoIa,
  listarMemoriaIa,
  listarPromptsIa,
  obtenerRoiIa,
} from "./actions";
import { VistaAiWorkspace } from "./vista-ai-workspace";

export const metadata = { title: "IA" };

export default async function PanelIaPage() {
  // La memoria y la biblioteca de prompts son decisiones a nivel
  // Negocio (mismo alcance que Wallet/Mi Plan) — Guardian/Staff no gestionan
  // esto (ADR-013: "el propietario podrá... guardar/aprobar/olvidar").
  const contexto = await verificarAccesoPanel(["BARBERIA"], "/panel/ia");

  const negocioId = contexto.negocioId!;
  const [consumo, memoria, prompts, roi] = await Promise.all([
    listarConsumoIa(negocioId),
    listarMemoriaIa(negocioId),
    listarPromptsIa(negocioId),
    obtenerRoiIa(negocioId),
  ]);

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <VistaAiWorkspace
        negocioId={negocioId}
        consumoInicial={consumo.ok ? consumo.data : []}
        memoriaInicial={memoria.ok ? memoria.data : []}
        promptsIniciales={prompts.ok ? prompts.data : []}
        roiInicial={roi.ok ? roi.data : null}
      />
    </div>
  );
}
