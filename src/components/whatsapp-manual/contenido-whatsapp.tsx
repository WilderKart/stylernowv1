"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  prepararMensajeCliente,
  prepararMensajeReserva,
  registrarContactoManual,
  type MensajePreparado,
  type Resultado,
} from "@/app/panel/whatsapp-manual/actions";
import { construirEnlaceWhatsApp } from "@/lib/whatsapp-manual/enlace";
import { INFO_TIPOS, TIPOS_MENSAJE, type TipoMensaje } from "@/lib/whatsapp-manual/plantillas";
import { ETIQUETA_ESTADO_CONTACTO, TIPOS_SIN_RESERVA, type EstadoContacto } from "@/lib/whatsapp-manual/reglas";

/**
 * Preparar y abrir un mensaje de WhatsApp (flujo MANUAL, enlace oficial wa.me).
 *
 *  · StylerNow arma el texto con datos reales; la persona lo revisa y puede editarlo.
 *  · «Abrir WhatsApp» solo abre WhatsApp con el chat y el texto prellenados. NO envía nada y StylerNow no sabe si se envió.
 *  · El registro posterior es una DECLARACIÓN de la persona (con confirmación explícita), nunca un estado de entrega.
 */

export type ContextoWhatsApp = { reservaId: string } | { negocioId: string; clienteId: string };

const hoyBogota = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

export function ContenidoWhatsApp({
  contexto,
  tipoInicial,
  clienteNombre,
  onVolver,
  onRegistrado,
}: {
  contexto: ContextoWhatsApp;
  tipoInicial: TipoMensaje;
  clienteNombre: string;
  onVolver: () => void;
  onRegistrado?: () => void;
}) {
  const claveContexto = "reservaId" in contexto ? `r:${contexto.reservaId}` : `c:${contexto.negocioId}:${contexto.clienteId}`;
  const [tipo, setTipo] = useState<TipoMensaje>(tipoInicial);
  const [preparado, setPreparado] = useState<MensajePreparado | null>(null);
  const [mensaje, setMensaje] = useState("");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [pendiente, setPendiente] = useState<EstadoContacto | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  function preparar(t: TipoMensaje): Promise<Resultado<MensajePreparado>> {
    return "reservaId" in contexto ? prepararMensajeReserva(contexto.reservaId, t) : prepararMensajeCliente(contexto.negocioId, contexto.clienteId, t);
  }

  function aplicar(r: Resultado<MensajePreparado>) {
    if (r.ok) {
      setPreparado(r.data);
      setMensaje(r.data.mensaje);
      setError(null);
    } else {
      setError(r.error);
    }
    setCargando(false);
  }

  // Carga inicial: solo actualiza el estado cuando responde el servidor (nunca de forma síncrona dentro del efecto).
  useEffect(() => {
    let activo = true;
    void preparar(tipoInicial).then((r) => {
      if (activo) aplicar(r);
    });
    return () => {
      activo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveContexto, tipoInicial]);

  async function elegirTipo(t: TipoMensaje) {
    if (t === tipo && preparado) return;
    setTipo(t);
    setCargando(true);
    setAbierto(false);
    setAviso(null);
    aplicar(await preparar(t));
  }

  const telefonoValido = preparado?.telefono.valido === true;
  const enlace = useMemo(() => {
    if (!preparado || !preparado.telefono.valido) return null;
    return construirEnlaceWhatsApp(preparado.telefono.e164, mensaje);
  }, [preparado, mensaje]);

  const tiposDisponibles: TipoMensaje[] = preparado?.tiposDisponibles ?? ("reservaId" in contexto ? [...TIPOS_MENSAJE] : TIPOS_SIN_RESERVA);
  const hoy = hoyBogota();
  const contactosDelTipo = (preparado?.contactos ?? []).filter((c) => c.motivo === tipo);
  const hoyYaRegistrado = contactosDelTipo.find((c) => c.dia === hoy);

  async function confirmarRegistro() {
    if (!pendiente || !preparado) return;
    setGuardando(true);
    const r = await registrarContactoManual({
      reservaId: preparado.reservaId,
      clienteId: preparado.reservaId ? null : preparado.clienteId,
      negocioId: preparado.reservaId ? null : preparado.negocioId,
      motivo: tipo,
      estado: pendiente,
    });
    setGuardando(false);
    setPendiente(null);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setAviso(`Registro guardado: ${ETIQUETA_ESTADO_CONTACTO[pendiente]}.`);
    // Refresca la lista de registros de este mensaje.
    const nuevo = await preparar(tipo);
    if (nuevo.ok) setPreparado((p) => (p ? { ...p, contactos: nuevo.data.contactos } : nuevo.data));
    onRegistrado?.();
  }

  const textoConfirmacion: Record<EstadoContacto, string> = {
    CONTACTO_REALIZADO: `¿Confirmas que ya contactaste a ${clienteNombre} por WhatsApp? StylerNow no puede verificar si el mensaje se envió: este registro lo declaras tú.`,
    NO_SE_PUDO_CONTACTAR: `¿Confirmas que no pudiste contactar a ${clienteNombre}? Quedará anotado como «No se pudo contactar».`,
    CLIENTE_RESPONDIO: `¿Confirmas que ${clienteNombre} respondió? Es un registro manual tuyo; StylerNow no lee los mensajes de WhatsApp.`,
    PENDIENTE: `¿Quitar la marca de hoy y dejar este contacto como pendiente? Los registros de días anteriores se conservan en el historial.`,
  };

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div>
        <p className="font-mono text-xs font-bold uppercase tracking-[0.72px] text-text">Mensaje por WhatsApp</p>
        <p className="mt-1 text-[11.5px] text-text-faint">
          StylerNow prepara el texto y abre WhatsApp. El mensaje <strong>no se envía solo</strong>: tú lo revisas y lo envías desde WhatsApp.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de mensaje">
        {tiposDisponibles.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={t === tipo}
            onClick={() => void elegirTipo(t)}
            className={`min-h-8 rounded-none border-2 px-2.5 text-[11.5px] font-bold ${t === tipo ? "border-ink bg-accent text-ink" : "border-border text-text-muted"}`}
          >
            {INFO_TIPOS[t].etiqueta}
          </button>
        ))}
      </div>

      {cargando ? <p className="text-[12.5px] text-text-faint" role="status">Preparando el mensaje…</p> : null}
      {error ? (
        <p className="text-[12.5px] font-semibold text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {!cargando && preparado ? (
        <>
          {!telefonoValido && !preparado.telefono.valido ? (
            <p className="border-2 border-danger p-2.5 text-[12.5px] font-semibold text-danger" role="alert">
              No se puede abrir WhatsApp: {preparado.telefono.mensaje}
            </p>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="mensaje-whatsapp" className="font-mono text-xs font-bold uppercase tracking-[0.72px] text-text">
              Vista previa (puedes editarla)
            </label>
            <textarea
              id="mensaje-whatsapp"
              value={mensaje}
              onChange={(e) => setMensaje(e.target.value)}
              rows={9}
              maxLength={1200}
              className="w-full border-2 border-border bg-bg p-3 text-[14px] leading-[21px] text-text outline-none focus:shadow-hard"
            />
            <p className="text-[11px] text-text-faint">
              {mensaje.length}/1200 · {preparado.plantillaPersonalizada ? "Usa la plantilla de tu negocio." : "Usa la plantilla por defecto."}
            </p>
            {preparado.faltantes.length > 0 ? (
              <p className="text-[11.5px] text-text-faint">
                No se incluyeron datos que no existen: {preparado.faltantes.join(", ")}.
              </p>
            ) : null}
          </div>

          {hoyYaRegistrado ? (
            <p className="text-[11.5px] font-semibold text-text-muted">
              Hoy ya anotaste este mensaje: {ETIQUETA_ESTADO_CONTACTO[hoyYaRegistrado.estado]}. Si lo abres otra vez, no se duplica el registro.
            </p>
          ) : null}

          {enlace && enlace.ok ? (
            <a
              href={enlace.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setAbierto(true)}
              className={buttonVariants({ variant: "primary", size: "md", className: "w-full" })}
            >
              Abrir WhatsApp
            </a>
          ) : (
            <>
              <Button variant="primary" disabled>
                Abrir WhatsApp
              </Button>
              {enlace && !enlace.ok ? (
                <p className="text-[12px] font-semibold text-danger" role="alert">
                  {enlace.mensaje}
                </p>
              ) : null}
            </>
          )}

          {abierto ? (
            <p className="border-2 border-border p-2.5 text-[12px] text-text-muted" role="status">
              Abrimos WhatsApp con tu mensaje listo. Revísalo y envíalo desde allí. Cuando termines, vuelve aquí si quieres dejar un registro.
            </p>
          ) : null}

          <div className="flex flex-col gap-2 border-t-2 border-border pt-3">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.72px] text-text">Registro manual (opcional)</p>
            <p className="text-[11.5px] text-text-faint">Lo anotas tú. StylerNow no sabe si el mensaje se envió, se entregó o se leyó.</p>
            <Button variant="secondary" size="sm" disabled={guardando} onClick={() => setPendiente("CONTACTO_REALIZADO")}>
              Marcar contacto realizado
            </Button>
            <Button variant="secondary" size="sm" disabled={guardando} onClick={() => setPendiente("NO_SE_PUDO_CONTACTAR")}>
              No se pudo contactar
            </Button>
            <Button variant="secondary" size="sm" disabled={guardando} onClick={() => setPendiente("CLIENTE_RESPONDIO")}>
              El cliente respondió
            </Button>
            {/* El registro es por día: solo se puede quitar la marca del registro de HOY (los días anteriores quedan como historial). */}
            {hoyYaRegistrado && hoyYaRegistrado.estado !== "PENDIENTE" ? (
              <Button variant="ghost" size="sm" disabled={guardando} onClick={() => setPendiente("PENDIENTE")}>
                Quitar la marca de hoy
              </Button>
            ) : null}
            {aviso ? (
              <p className="text-[12px] font-semibold text-success" role="status">
                {aviso}
              </p>
            ) : null}
          </div>

          {preparado.contactos.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="font-mono text-xs font-bold uppercase tracking-[0.72px] text-text">Historial de este cliente</p>
              {preparado.contactos.map((c, i) => (
                <p key={`${c.motivo}-${c.actualizadoEn}-${i}`} className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-text-muted">
                  <Badge tone="neutral">{INFO_TIPOS[c.motivo].etiqueta}</Badge>
                  <span>{ETIQUETA_ESTADO_CONTACTO[c.estado]}</span>
                  <span className="text-text-faint">· {c.dia === hoy ? "hoy" : c.dia}</span>
                </p>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      <Button variant="ghost" onClick={onVolver}>
        Volver
      </Button>

      <ConfirmDialog
        isOpen={pendiente !== null}
        onOpenChange={(abrir) => {
          if (!abrir) setPendiente(null);
        }}
        onConfirm={() => void confirmarRegistro()}
        onCancel={() => setPendiente(null)}
        title={pendiente === "PENDIENTE" ? "Quitar la marca" : "Registrar contacto"}
        description={pendiente ? textoConfirmacion[pendiente] : ""}
        confirmLabel={pendiente === "PENDIENTE" ? "Quitar" : "Sí, registrar"}
        cancelLabel="Cancelar"
      />
    </div>
  );
}
