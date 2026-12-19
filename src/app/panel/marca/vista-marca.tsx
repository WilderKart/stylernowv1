"use client";

import { Chip, ChipGroup, Label, Meta, Num, Panel, Poster, SectionTitle, Status } from "@/components/brutal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { comprimirADataUrl } from "@/lib/imagen/comprimir";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ModalPagoPendienteBold, type CobroModal } from "@/components/pagos/modal-pago-pendiente-bold";
import { guardarMarca, iniciarPagoMiMarca, solicitarActivacionMarca, subirLogoMarca } from "./actions";

export interface MarcaInicial {
  nombre: string;
  slogan: string;
  logoUrl: string | null;
  colorPrimario: string;
  colorSecundario: string;
  publicada: boolean;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

export function VistaMarca({
  activo,
  vigenteHasta,
  precioTexto,
  nombreNegocio,
  logoNegocio,
  marca,
}: {
  activo: boolean;
  vigenteHasta: string | null;
  precioTexto: string | null;
  nombreNegocio: string;
  logoNegocio: string | null;
  marca: MarcaInicial | null;
}) {
  return (
    <main className="mx-auto w-full max-w-5xl lg:max-w-6xl 2xl:max-w-[1400px] min-w-0 flex-1 px-5 py-8 sm:px-10">
      <Num>Add-on</Num>
      <Poster as="h1" size={3} className="mb-6 break-words">
        Mi Marca
      </Poster>
      {activo ? (
        <>
          <RenovarMarca vigenteHasta={vigenteHasta} precioTexto={precioTexto} />
          <FormularioMarca nombreNegocio={nombreNegocio} logoNegocio={logoNegocio} marca={marca} />
        </>
      ) : (
        <OfertaMarca precioTexto={precioTexto} />
      )}
    </main>
  );
}

// ── Estado sin add-on: producto + solicitud ──────────────────────────────

/** Botón de pago de Mi Marca (un mes) con Bold. */
function useCobroMiMarca() {
  const [pendiente, iniciar] = useTransition();
  const [cobro, setCobro] = useState<CobroModal | null>(null);

  function pagar() {
    iniciar(async () => {
      const r = await iniciarPagoMiMarca();
      if (!r.ok) return void toast.error(r.error);
      setCobro({ pagoId: r.data.pagoId, preferenciaId: r.data.preferenciaId, url: r.data.url, titulo: "Mi Marca · 1 mes" });
    });
  }
  const modal = (
    <ModalPagoPendienteBold
      key={cobro?.pagoId ?? "sin-cobro"}
      cobro={cobro}
      onCerrar={() => setCobro(null)}
      onAprobado={() => window.location.reload()}
      onReintentar={() => {
        setCobro(null);
        pagar();
      }}
    />
  );
  return { pendiente, pagar, modal };
}

function RenovarMarca({ vigenteHasta, precioTexto }: { vigenteHasta: string | null; precioTexto: string | null }) {
  const { pendiente, pagar, modal } = useCobroMiMarca();
  if (!vigenteHasta) return null; // activación manual sin vencimiento: no hay nada que renovar
  return (
    <Panel className="mb-4 min-w-0">
      {modal}
      <div className="p-card__b flex flex-wrap items-center justify-between gap-3">
        <Meta className="break-words">
          Mi Marca está activo hasta el {new Date(vigenteHasta).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" })}.
        </Meta>
        <Button size="sm" variant="secondary" onClick={pagar} loading={pendiente}>
          {precioTexto ? `Renovar un mes · ${precioTexto}` : "Renovar un mes"}
        </Button>
      </div>
    </Panel>
  );
}

function OfertaMarca({ precioTexto }: { precioTexto: string | null }) {
  const { pendiente, pagar, modal } = useCobroMiMarca();
  const [pendienteSoporte, iniciarSoporte] = useTransition();
  const [enviada, setEnviada] = useState(false);

  function solicitarPorSoporte() {
    iniciarSoporte(async () => {
      const r = await solicitarActivacionMarca();
      if (!r.ok) return void toast.error(r.error);
      setEnviada(true);
      toast.success(r.data.yaExistia ? "Ya tienes una solicitud abierta. Te contactaremos pronto." : "Solicitud enviada. Te contactaremos pronto.");
    });
  }

  return (
    <Panel className="min-w-0">
      {modal}
      <div className="p-card__h flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>Haz que tu página sea tuya</SectionTitle>
        <Status tone={precioTexto ? "ok" : "warn"}>{precioTexto ? `${precioTexto} / mes` : "PENDIENTE"}</Status>
      </div>
      <div className="p-card__b flex min-w-0 flex-col gap-4">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text">
          <li>Tu nombre de marca y slogan en tu página pública.</li>
          <li>Tu logo y tus colores en lugar de los de StylerNow.</li>
          <li>Borrador y publicación: tú decides cuándo se ve.</li>
        </ul>
        <Meta className="break-words">Pagas con Bold (tarjeta, PSE, Nequi o efectivo). Se activa por un mes apenas se aprueba el pago y puedes renovarlo aquí.</Meta>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={pagar} loading={pendiente} disabled={!precioTexto}>
            {precioTexto ? `Activar Mi Marca · ${precioTexto}` : "Activar Mi Marca"}
          </Button>
          <Button variant="ghost" onClick={solicitarPorSoporte} loading={pendienteSoporte} disabled={enviada}>
            {enviada ? "Solicitud enviada" : "Prefiero coordinarlo por soporte"}
          </Button>
          <Link href="/panel/soporte" className="sn-label underline">
            Ver mis tickets
          </Link>
        </div>
      </div>
    </Panel>
  );
}

// ── Estado con add-on: formulario + vista previa ─────────────────────────

function FormularioMarca({ nombreNegocio, logoNegocio, marca }: { nombreNegocio: string; logoNegocio: string | null; marca: MarcaInicial | null }) {
  const router = useRouter();
  const [guardando, iniciar] = useTransition();
  const [subiendo, setSubiendo] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);

  const [nombre, setNombre] = useState(marca?.nombre ?? nombreNegocio);
  const [slogan, setSlogan] = useState(marca?.slogan ?? "");
  const [logoUrl, setLogoUrl] = useState<string | null>(marca?.logoUrl ?? logoNegocio);
  const [primario, setPrimario] = useState(marca?.colorPrimario ?? "#ff6600");
  const [secundario, setSecundario] = useState(marca?.colorSecundario ?? "#0A0A0A");
  const [publicada, setPublicada] = useState(marca?.publicada ?? false);

  const primarioOk = HEX.test(primario);
  const secundarioOk = HEX.test(secundario);
  const nombreOk = nombre.trim().length >= 1 && nombre.trim().length <= 60;

  async function elegirArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setSubiendo(true);
    // Logo de negocio: WebP 0.8, ancho máx. 1280 px (utilidad central). Valida tipo y 5 MB.
    const comprimida = await comprimirADataUrl(f, "media");
    if (!comprimida.ok) {
      setSubiendo(false);
      return void toast.error(comprimida.error);
    }
    const r = await subirLogoMarca(comprimida.data);
    setSubiendo(false);
    if (!r.ok) return void toast.error(r.error);
    setLogoUrl(r.data.url);
    toast.success("Logo subido. Guarda para aplicarlo.");
  }

  function guardar(publicar: boolean) {
    if (!nombreOk) return void toast.error("Escribe un nombre de marca (máx. 60 caracteres).");
    if (!primarioOk || !secundarioOk) return void toast.error("Los colores deben tener formato #RRGGBB.");
    iniciar(async () => {
      const r = await guardarMarca({ nombre, slogan, logoUrl, colorPrimario: primario, colorSecundario: secundario, publicar });
      if (!r.ok) return void toast.error(r.error);
      setPublicada(publicar);
      toast.success(publicar ? "Marca publicada." : "Borrador guardado.");
      router.refresh();
    });
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
      <Panel className="min-w-0">
        <div className="p-card__h flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>Tu marca</SectionTitle>
          <Status tone={publicada ? "ok" : "warn"}>{publicada ? "Publicada" : "Borrador"}</Status>
        </div>
        <div className="p-card__b flex min-w-0 flex-col gap-4">
          <Input label="Nombre de marca" maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} error={nombreOk ? undefined : "Obligatorio"} />
          <Input label="Slogan" maxLength={120} value={slogan} onChange={(e) => setSlogan(e.target.value)} />

          <div className="flex min-w-0 flex-col gap-2">
            <Label>Logo</Label>
            <div className="flex flex-wrap items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {logoUrl ? <img src={logoUrl} alt="Logo de la marca" className="size-16 border-2 border-border object-cover" /> : <Meta>Sin logo</Meta>}
              <Button variant="secondary" onClick={() => archivo.current?.click()} loading={subiendo}>
                {logoUrl ? "Cambiar logo" : "Subir logo"}
              </Button>
              {logoUrl ? (
                <Button variant="ghost" onClick={() => setLogoUrl(null)}>
                  Quitar
                </Button>
              ) : null}
            </div>
            <input ref={archivo} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={elegirArchivo} />
            <Meta>PNG, JPG o WebP, hasta 5 MB.</Meta>
          </div>

          <CampoColor etiqueta="Color primario" valor={primario} onChange={setPrimario} ok={primarioOk} />
          <CampoColor etiqueta="Color secundario" valor={secundario} onChange={setSecundario} ok={secundarioOk} />

          <div className="flex min-w-0 flex-col gap-2">
            <Label>Estado</Label>
            <ChipGroup aria-label="Estado de la marca">
              <Chip selected={!publicada} onClick={() => setPublicada(false)}>
                Borrador
              </Chip>
              <Chip selected={publicada} onClick={() => setPublicada(true)}>
                Publicada
              </Chip>
            </ChipGroup>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button onClick={() => guardar(publicada)} loading={guardando}>
              {publicada ? "Guardar y publicar" : "Guardar borrador"}
            </Button>
          </div>
        </div>
      </Panel>

      <div className="flex min-w-0 flex-col gap-2">
        <Label>Vista previa</Label>
        <VistaPrevia nombre={nombre} slogan={slogan} logoUrl={logoUrl} primario={primarioOk ? primario : "#ff6600"} secundario={secundarioOk ? secundario : "#0A0A0A"} />
        <Meta>Así se verá tu página pública cuando la marca esté publicada.</Meta>
      </div>
    </div>
  );
}

function CampoColor({ etiqueta, valor, onChange, ok }: { etiqueta: string; valor: string; onChange: (v: string) => void; ok: boolean }) {
  return (
    <div className="flex min-w-0 items-end gap-3">
      <div className="min-w-0 flex-1">
        <Input label={etiqueta} value={valor} maxLength={7} placeholder="#RRGGBB" onChange={(e) => onChange(e.target.value.trim())} error={ok ? undefined : "Formato #RRGGBB"} />
      </div>
      <input
        type="color"
        aria-label={`Elegir ${etiqueta.toLowerCase()}`}
        value={ok ? valor : "#000000"}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        className="size-12 shrink-0 cursor-pointer border-2 border-border bg-bg p-0"
      />
    </div>
  );
}

/** Perfil de marca estilo C25: banda de color primario, logo, nombre, slogan y CTA en secundario. */
function VistaPrevia({ nombre, slogan, logoUrl, primario, secundario }: { nombre: string; slogan: string; logoUrl: string | null; primario: string; secundario: string }) {
  return (
    <div className="min-w-0 overflow-hidden border-2 border-border shadow-hard" style={{ background: "var(--app-bg)" }}>
      <div className="flex min-w-0 items-center gap-4 p-5" style={{ background: primario }}>
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt="" className="size-16 shrink-0 border-2 object-cover" style={{ borderColor: secundario }} />
        ) : (
          <div className="grid size-16 shrink-0 place-items-center border-2 font-mono text-xl font-bold" style={{ borderColor: secundario, color: secundario }}>
            {(nombre.trim()[0] ?? "?").toUpperCase()}
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="poster-4 break-words" style={{ color: secundario }}>
            {nombre.trim() || "Tu marca"}
          </span>
          {slogan.trim() ? (
            <span className="sn-meta break-words" style={{ color: secundario }}>
              {slogan}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-3 p-5">
        <Meta>Servicios · Equipo · Reseñas</Meta>
        <span className="inline-flex min-h-12 items-center justify-center self-start border-2 px-4 font-mono text-xs font-bold tracking-[0.72px] uppercase" style={{ background: secundario, color: primario, borderColor: secundario }}>
          Reservar cita
        </span>
      </div>
    </div>
  );
}
