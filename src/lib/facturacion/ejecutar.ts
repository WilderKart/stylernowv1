import "server-only";
import { REMITENTE_CORREO } from "@/lib/correo/remitente";
import { enviarAlertaOperativa } from "@/lib/observabilidad/alertas";
import { configFacturacion } from "./config";
import { enviarPorResend, redactarCorreoFiscal } from "./correo";
import { crearProveedor } from "./proveedores";
import { descargarArchivoFiscal, repositorioFiscal, rpcFiscal } from "./repositorio";
import { procesarColaFiscal } from "./servicio";
import type { Emision, EntornoFiscal } from "./tipos";

interface FilaCorreo {
  id: string;
  cufe: string;
  emision: Emision;
  pdf_ruta: string;
  pdf_sha256: string;
  xml_ruta: string | null;
  xml_sha256: string | null;
  adjunto_ruta: string | null;
  adjunto_sha256: string | null;
  correo_intentos: number;
  correo_solicitud: number;
}

async function enviarCorreos(entorno: EntornoFiscal, fin: number) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { enviados: 0, fallidos: 0, motivo: "SIN_RESEND_API_KEY" };
  let enviados = 0;
  let fallidos = 0;
  // De uno en uno: lo que no cabe en el tiempo disponible no se toma, así que no gasta intentos.
  for (let i = 0; i < 10 && Date.now() < fin; i += 1) {
    const [f] = await rpcFiscal<FilaCorreo[]>("fiscal_correo_tomar", { p_entorno: entorno, p_limite: 1 });
    if (!f) break;
    try {
      // Algunos proveedores solo entregan el AttachedDocument comprimido: se adjunta ese.
      const conXml = Boolean(f.xml_ruta);
      const [pdf, xml] = await Promise.all([
        descargarArchivoFiscal(f.pdf_ruta, f.pdf_sha256),
        descargarArchivoFiscal((conXml ? f.xml_ruta : f.adjunto_ruta)!, conXml ? f.xml_sha256 : f.adjunto_sha256),
      ]);
      const r = await enviarPorResend(redactarCorreoFiscal(f, f.emision, { pdf, xml, extensionXml: conXml ? "xml" : "zip" }, f.correo_intentos, f.correo_solicitud), REMITENTE_CORREO, apiKey);
      await rpcFiscal("fiscal_correo_resultado", { p_id: f.id, p_estado: r.ok ? "ENVIADO" : "ERROR", p_correo_id: r.ok ? r.id : null, p_error: r.ok ? null : r.error });
      if (r.ok) enviados += 1;
      else fallidos += 1;
    } catch (e) {
      fallidos += 1;
      await rpcFiscal("fiscal_correo_resultado", { p_id: f.id, p_estado: "ERROR", p_correo_id: null, p_error: e instanceof Error ? e.message.slice(0, 120) : "ERROR" });
    }
  }
  return { enviados, fallidos };
}

/** Una pasada completa. La llaman la base (cada 5 min), el cron diario y la consola de administración. */
export async function ejecutarFacturacion(limite = 10, presupuestoMs = 15_000) {
  const cfg = configFacturacion();
  if (!cfg.activa) return { activa: false as const, motivo: cfg.motivo };

  const recuperados = await rpcFiscal<number>("fiscal_conciliar", { p_limite: 100 });
  const proveedor = crearProveedor(cfg);
  const cola = await procesarColaFiscal(
    { repo: repositorioFiscal, proveedor, entorno: cfg.entorno, enviarCorreoProveedor: cfg.correo === "proveedor", presupuestoMs },
    limite,
  );
  await rpcFiscal("fiscal_registrar_canal", { p_canal: cfg.correo, p_entorno: cfg.entorno });
  const correo = cfg.correo === "resend" ? await enviarCorreos(cfg.entorno, Date.now() + 8_000) : null;

  const alertas = await rpcFiscal<Record<string, number | boolean | string | null>>("fiscal_alertas", { p_entorno: cfg.entorno });
  const graves = ["atrasados", "rechazados", "revision", "numeracion_baja", "resolucion_por_vencer", "cobros_en_revision", "sin_clasificar"].filter((k) => Number(alertas[k] ?? 0) > 0);
  const pausada = Boolean(cola.pausada || alertas.pausada);
  const asuntos = [...graves, ...(cola.errores.length > 0 ? ["errores"] : [])].join(",");
  // La base decide si toca avisar: la misma situación no se repite en cada pasada.
  const huella = pausada || asuntos ? `${cfg.entorno}|${pausada ? "pausada" : "activa"}|${asuntos}` : "";
  if (await rpcFiscal<boolean>("fiscal_alerta_reservar", { p_huella: huella })) {
    await enviarAlertaOperativa({
      tipo: "SALUD",
      titulo: "Facturación electrónica requiere atención",
      severidad: pausada ? "error" : "warning",
      detalle: { pausada, asuntos: asuntos || "pausa", errores: cola.errores.length },
    });
  }
  return { activa: true as const, proveedor: cfg.proveedor, entorno: cfg.entorno, recuperados, cola: { ...cola, errores: cola.errores.length }, correo, alertas };
}
