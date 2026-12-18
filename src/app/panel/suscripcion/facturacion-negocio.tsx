"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { descargarDocumentoFiscal, guardarPerfilFiscal, reenviarFacturaPorCorreo, type DatosPerfilFiscal, type FacturaNegocio, type PerfilFiscal } from "./facturacion-actions";

const ESTADOS: Record<string, string> = {
  PENDIENTE: "En proceso",
  PENDIENTE_DATOS: "Faltan tus datos de facturación",
  PENDIENTE_CONFIG: "En proceso",
  EMITIENDO: "En proceso",
  EN_VALIDACION: "En validación DIAN",
  INCIERTA: "Confirmando con la DIAN",
  RECHAZADA: "En corrección",
  REVISION_MANUAL: "En revisión",
  ERROR_NO_RECUPERABLE: "En revisión",
  VALIDADA: "Validada por la DIAN",
};
const CORREO: Record<string, string> = { PENDIENTE: "Correo pendiente", ENVIANDO: "Enviando correo", ENVIADO: "Correo enviado", ENTREGADO: "Correo entregado", REBOTADO: "El correo rebotó", ERROR: "No se pudo enviar el correo", POR_PROVEEDOR: "Correo enviado por el proveedor" };
const CONCEPTOS: Record<string, string> = { PLAN: "Plan", UPGRADE: "Mejora de plan", STAFF_EXTRA: "Barberos adicionales", SEDE_EXTRA: "Sedes adicionales", MI_MARCA: "Mi Marca", ADS_RECARGA: "Recarga de publicidad", WHATSAPP_PAQUETE: "Conversaciones de WhatsApp", CREDITOS_IA: "Créditos de IA" };

const SELECT = "min-h-12 w-full border-2 border-border bg-bg px-3 text-[15px] text-text";
const ETIQUETA = "font-mono text-xs font-bold uppercase tracking-[0.72px] text-text";

export function FacturacionNegocio({ negocioId, perfil, documentos }: { negocioId: string; perfil: PerfilFiscal | null; documentos: FacturaNegocio[] }) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [f, setF] = useState<DatosPerfilFiscal>({
    tipo_persona: (perfil?.tipo_persona as DatosPerfilFiscal["tipo_persona"]) ?? "NATURAL",
    tipo_documento: (perfil?.tipo_documento as DatosPerfilFiscal["tipo_documento"]) ?? "CC",
    numero: perfil?.numero ?? "",
    dv: perfil?.dv ?? "",
    razon_social: perfil?.razon_social ?? "",
    email_facturacion: perfil?.email_facturacion ?? "",
    direccion: perfil?.direccion ?? "",
    ciudad_dane: perfil?.ciudad_dane ?? "",
    responsabilidad: (perfil?.responsabilidad as DatosPerfilFiscal["responsabilidad"]) ?? "",
    responsable_iva: perfil?.responsable_iva ?? false,
  });
  const cambiar = <K extends keyof DatosPerfilFiscal>(k: K, v: DatosPerfilFiscal[K]) => setF((x) => ({ ...x, [k]: v }));

  const ejecutar = (accion: () => Promise<{ ok: boolean; error?: string }>, exito: string) =>
    iniciar(async () => {
      setAviso(null);
      const r = await accion();
      setAviso({ ok: r.ok, texto: r.ok ? exito : (r.error ?? "No se pudo completar.") });
      if (r.ok) router.refresh();
    });

  const descargar = (docId: string, clase: "pdf" | "xml") =>
    iniciar(async () => {
      const r = await descargarDocumentoFiscal(docId, clase);
      if (r.ok) window.location.assign(r.data.url);
      else setAviso({ ok: false, texto: r.error });
    });

  return (
    <section id="datos-facturacion" className="mx-auto w-full max-w-2xl min-w-0 scroll-mt-24 px-4 pb-10 sm:px-8 lg:max-w-6xl 2xl:max-w-[1400px]">
      <h2 className="section mb-3">Datos de facturación</h2>
      <p className="sn-meta mb-3">Con estos datos StylerNow te emite la factura electrónica de lo que le compras. No son los de las facturas que tú entregas a tus clientes.</p>
      <form
        className="mb-8 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          ejecutar(() => guardarPerfilFiscal(negocioId, f), "Datos guardados.");
        }}
      >
        <label className="flex flex-col gap-2">
          <span className={ETIQUETA}>Tipo de persona</span>
          <select className={SELECT} value={f.tipo_persona} onChange={(e) => {
            const v = e.target.value as DatosPerfilFiscal["tipo_persona"];
            setF((x) => ({ ...x, tipo_persona: v, tipo_documento: v === "JURIDICA" ? "NIT" : x.tipo_documento }));
          }}>
            <option value="NATURAL">Persona natural</option>
            <option value="JURIDICA">Persona jurídica</option>
          </select>
        </label>
        <label className="flex flex-col gap-2">
          <span className={ETIQUETA}>Documento</span>
          <select className={SELECT} value={f.tipo_documento} onChange={(e) => cambiar("tipo_documento", e.target.value as DatosPerfilFiscal["tipo_documento"])}>
            <option value="NIT">NIT</option>
            {f.tipo_persona === "NATURAL" ? (
              <>
                <option value="CC">Cédula de ciudadanía</option>
                <option value="CE">Cédula de extranjería</option>
                <option value="PASAPORTE">Pasaporte</option>
                <option value="PPT">PPT</option>
              </>
            ) : null}
          </select>
        </label>
        <Input label="Número (sin dígito de verificación)" value={f.numero} onChange={(e) => cambiar("numero", e.target.value)} required maxLength={20} />
        {f.tipo_documento === "NIT" ? <Input label="Dígito de verificación" inputMode="numeric" value={f.dv} onChange={(e) => cambiar("dv", e.target.value.replace(/\D/g, ""))} required maxLength={1} /> : <span className="hidden sm:block" />}
        <div className="sm:col-span-2">
          <Input label={f.tipo_persona === "JURIDICA" ? "Razón social" : "Nombre completo"} value={f.razon_social} onChange={(e) => cambiar("razon_social", e.target.value)} required maxLength={150} />
        </div>
        <div className="sm:col-span-2">
          <Input label="Correo de facturación" type="email" value={f.email_facturacion} onChange={(e) => cambiar("email_facturacion", e.target.value)} required maxLength={150} />
        </div>
        <Input label="Dirección (opcional)" value={f.direccion} onChange={(e) => cambiar("direccion", e.target.value)} maxLength={200} />
        <Input label="Código DANE de la ciudad (opcional)" inputMode="numeric" value={f.ciudad_dane} onChange={(e) => cambiar("ciudad_dane", e.target.value.replace(/\D/g, ""))} maxLength={5} />
        <label className="flex flex-col gap-2">
          <span className={ETIQUETA}>Responsabilidad tributaria</span>
          <select className={SELECT} value={f.responsabilidad} onChange={(e) => cambiar("responsabilidad", e.target.value as DatosPerfilFiscal["responsabilidad"])}>
            <option value="">No aplica / no sé</option>
            <option value="O-13">Gran contribuyente (O-13)</option>
            <option value="O-15">Autorretenedor (O-15)</option>
            <option value="O-23">Agente de retención de IVA (O-23)</option>
            <option value="O-47">Régimen simple (O-47)</option>
            <option value="R-99-PN">No aplica (R-99-PN)</option>
          </select>
        </label>
        <label className="flex min-h-12 items-center gap-2 self-end text-[14px]">
          <input type="checkbox" className="size-5" checked={f.responsable_iva} onChange={(e) => cambiar("responsable_iva", e.target.checked)} /> Soy responsable de IVA
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" className="w-full" loading={pendiente}>Guardar datos de facturación</Button>
        </div>
      </form>
      {aviso ? <p role="status" className={`mb-4 border-2 border-border p-3 text-[13px] ${aviso.ok ? "" : "border-danger text-danger"}`}>{aviso.texto}</p> : null}

      <h2 className="section mb-3">Facturas de StylerNow</h2>
      {documentos.length === 0 ? (
        <p className="sn-meta">Todavía no hay facturas electrónicas.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {documentos.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 border-2 border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[14px] font-bold break-words">
                  {d.tipo === "FACTURA" ? "Factura" : "Nota crédito"} {d.numero ? `${d.prefijo ?? ""}${d.numero}` : "(sin número aún)"} · {CONCEPTOS[d.concepto] ?? d.concepto}
                </span>
                <span className="text-[14px] font-bold">{new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(d.total)}</span>
              </div>
              <span className="sn-meta">
                {new Date(d.created_at).toLocaleDateString("es-CO", { timeZone: "America/Bogota" })} · {ESTADOS[d.estado] ?? d.estado}
                {d.estado === "VALIDADA" ? ` · ${CORREO[d.correo_estado] ?? d.correo_estado}` : ""}
                {d.entorno === "SANDBOX" ? " · PRUEBA" : ""}
              </span>
              {d.estado === "VALIDADA" ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!d.pdf_at || pendiente} onClick={() => descargar(d.id, "pdf")}>PDF</Button>
                  <Button size="sm" disabled={!d.xml_at || pendiente} onClick={() => descargar(d.id, "xml")}>XML</Button>
                  {["ENVIADO", "ENTREGADO", "REBOTADO", "ERROR"].includes(d.correo_estado) ? (
                    <Button size="sm" disabled={pendiente} onClick={() => ejecutar(() => reenviarFacturaPorCorreo(d.id), "Reenvío programado.")}>Reenviar al correo</Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
