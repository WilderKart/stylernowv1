import { EmptyState } from "@/components/brutal";
import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { obtenerCatalogoPais } from "@/lib/planes/catalogo";
import { boldDisponible } from "./bold-actions";
import { reconciliarPendientesDeNegocio } from "@/lib/pagos/bold/servicio";
import { listarPagosSuscripcion, obtenerCatalogoPlanes, obtenerMiSuscripcion } from "./actions";
import { obtenerConfigPrueba } from "./config-prueba";
import { obtenerFacturacionNegocio } from "./facturacion-actions";
import { FacturacionNegocio } from "./facturacion-negocio";
import { obtenerUsoNegocio } from "./datos";
import { VistaSuscripcion } from "./vista-suscripcion";

export const metadata = { title: "Plan y facturación" };

export default async function SuscripcionPage() {
  // 04_Subscriptions_Lifecycle.md: solo la Barbería (dueña de la
  // suscripción) gestiona upgrade/downgrade/cancelación — Guardian/Staff no.
  const contexto = await verificarAccesoPanel(["BARBERIA"], "/panel/suscripcion");
  const negocioId = contexto.negocioId!;

  // Primero se confirma con Bold lo que haya quedado pendiente (retorno de PSE sin el modal abierto, webhook que no llegó).
  await reconciliarPendientesDeNegocio(negocioId);

  const [suscripcionRes, planesRes, uso, configPrueba, pagosRes, facturacionRes, boldOk] = await Promise.all([
    obtenerMiSuscripcion(negocioId),
    obtenerCatalogoPlanes(),
    obtenerUsoNegocio(negocioId),
    obtenerConfigPrueba(),
    listarPagosSuscripcion(negocioId),
    obtenerFacturacionNegocio(negocioId),
    boldDisponible(),
  ]);

  if (!suscripcionRes.ok) {
    return (
      <div className="flex min-h-dvh flex-col bg-app">
        <PanelNav rol={contexto.rol} />
        <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8 sm:px-8 lg:max-w-6xl 2xl:max-w-[1400px]">
          <EmptyState
            big="Error"
            title="No pudimos cargar tu plan"
            hint={suscripcionRes.error}
          />
        </main>
      </div>
    );
  }

  // El país sale de la suscripción/negocio en BD, nunca del navegador.
  const catalogo = await obtenerCatalogoPais(suscripcionRes.data.paisCodigo || uso.paisNegocio || "CO");

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <VistaSuscripcion
        negocioId={negocioId}
        suscripcionInicial={suscripcionRes.data}
        planes={planesRes.ok ? planesRes.data : []}
        catalogo={catalogo}
        uso={{ sedes: uso.sedes, staff: uso.staff }}
        fundador={uso.fundador}
        configPrueba={configPrueba}
        pagos={pagosRes.ok ? pagosRes.data : []}
        boldDisponible={boldOk}
      />
      {/* Solo Colombia en esta fase; si la base aún no tiene el módulo, la sección no aparece. */}
      {facturacionRes.ok && (suscripcionRes.data.paisCodigo || "CO") === "CO" ? (
        <FacturacionNegocio negocioId={negocioId} perfil={facturacionRes.data.perfil} documentos={facturacionRes.data.documentos} />
      ) : null}
    </div>
  );
}
