import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { whatsappApiActiva } from "@/lib/whatsapp/modo";
import { listarPlantillasWhatsApp } from "@/app/panel/whatsapp-manual/actions";
import { obtenerResumenWhatsApp } from "./actions";
import { VistaWhatsApp } from "./vista-whatsapp";
import { VistaWhatsAppManual } from "./vista-manual";

export const metadata = { title: "WhatsApp" };

export default async function WhatsAppPage() {
  // Las plantillas del negocio las edita solo el dueño; Guardian queda fuera (igual que Publicidad).
  const contexto = await verificarAccesoPanel(["BARBERIA"], "/panel/whatsapp");
  const negocioId = contexto.negocioId!;

  // Fase actual: WhatsApp MANUAL (wa.me). El módulo de la API (cuotas, recargas, campañas) se conserva pero no se muestra
  // ni se consulta hasta que exista un proveedor oficial conectado (ver lib/whatsapp/modo.ts).
  const apiActiva = whatsappApiActiva();
  const [plantillas, resumen] = await Promise.all([listarPlantillasWhatsApp(negocioId), apiActiva ? obtenerResumenWhatsApp() : Promise.resolve(null)]);

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <VistaWhatsAppManual negocioId={negocioId} plantillas={plantillas.ok ? plantillas.data : null} errorInicial={plantillas.ok ? null : plantillas.error} />
      {apiActiva && resumen ? <VistaWhatsApp resumen={resumen.ok ? resumen.data : null} errorInicial={resumen.ok ? null : resumen.error} /> : null}
    </div>
  );
}
