"use client";

import { trasladarStaff } from "@/app/panel/sedes/actions";
import {
  cambiarRolEquipo,
  promoverGuardian,
  reactivarStaff,
  retirarStaff,
  revocarGuardian,
  suspenderStaff,
  type EventoHistorial,
} from "@/app/panel/staff/actions";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import type { PermisosPanel } from "@/lib/auth/resolver-contexto";
import { DESCRIPCION_ROL, ETIQUETA_ROL, ROLES_ASIGNABLES, rolConsumeCupo, type RolAsignable, type RolEquipo } from "@/lib/auth/roles-equipo";
import type { Database } from "@/types/database";
import { useRouter } from "next/navigation";
import { useState } from "react";

type StaffVista = Database["public"]["Views"]["vista_staff_negocio"]["Row"];

const ETIQUETA_ACCION: Record<string, string> = {
  STAFF_INVITADO: "Invitado",
  STAFF_INVITACION_REENVIADA: "Invitación reenviada",
  STAFF_INVITACION_CANCELADA: "Invitación cancelada",
  STAFF_INVITACION_RECHAZADA: "Rechazó la invitación",
  STAFF_VINCULADO: "Aceptó la invitación — ingresó al equipo",
  STAFF_TRASLADADO: "Trasladado de sede",
  STAFF_PROMOVIDO_GUARDIAN: "Promovido a Guardian",
  STAFF_GUARDIAN_REVOCADO: "Se le retiró el perfil Guardian",
  STAFF_SUSPENDIDO: "Suspendido",
  STAFF_REACTIVADO: "Reactivado",
  STAFF_RETIRADO: "Se le retiró el acceso",
  STAFF_ROL_CAMBIADO: "Cambió su rol en el equipo",
  STAFF_NIVEL_CONSOLIDADO: "Nivel de la temporada",
};

const ESTADO_TONO: Record<string, "success" | "danger" | "neutral"> = {
  ACTIVO: "success",
  SUSPENDIDO: "danger",
  RETIRADO: "neutral",
  INVITADO: "neutral",
};

export function DetalleStaff({
  staff,
  permisos,
  otrasSedes,
  historialInicial,
  rolEquipo,
  puedeCambiarRol,
  sinCupoDisponible,
  bloqueServicios = null,
  bloqueHorario = null,
}: {
  /** Sección «Servicios que presta» (solo el propietario, y solo si la persona atiende clientes). */
  bloqueServicios?: React.ReactNode;
  bloqueHorario?: React.ReactNode;
  staff: StaffVista;
  permisos: PermisosPanel;
  otrasSedes: { id: string; nombre: string }[];
  historialInicial: EventoHistorial[];
  /** Rol derivado (la base de datos lo calcula: rol_equipo). */
  rolEquipo: RolEquipo;
  /** Solo el propietario cambia roles, y nunca el suyo. */
  puedeCambiarRol: boolean;
  /** El plan no tiene cupo libre: se deshabilitan los roles que ocupan cupo para quien hoy no lo ocupa. */
  sinCupoDisponible: boolean;
}) {
  const router = useRouter();
  const [historial] = useState(historialInicial);
  const [error, setError] = useState<string | null>(null);
  const [accionando, setAccionando] = useState(false);
  const [destino, setDestino] = useState("");
  const [confirmar, setConfirmar] = useState<null | { tipo: "PROMOVER"|"REVOCAR"|"RETIRAR"; motivo?: string } | { tipo: "SUSPENDER"; motivo: string }>(null);
  const rolActual: RolAsignable = rolEquipo === "BUSINESS_OWNER" ? "BARBER" : rolEquipo;
  const [rolNuevo, setRolNuevo] = useState<RolAsignable>(rolActual);

  const activo = staff.estado === "ACTIVO";
  const suspendido = staff.estado === "SUSPENDIDO";
  const retirado = staff.estado === "RETIRADO";

  async function ejecutar(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setAccionando(true);
    setError(null);
    const res = await fn();
    setAccionando(false);
    if (!res.ok) return setError(res.error ?? "Error inesperado.");
    router.refresh();
  }

  function onPromover() { setConfirmar({ tipo: "PROMOVER" }); }
  function onRevocar() { setConfirmar({ tipo: "REVOCAR" }); }
  function onSuspender() { setConfirmar({ tipo: "SUSPENDER", motivo: "" }); }
  async function onReactivar() { ejecutar(() => reactivarStaff(staff.vinculo_id!)); }
  function onRetirar() { setConfirmar({ tipo: "RETIRAR", motivo: "" }); }
  async function ejecutarConfirmado() {
    if (!confirmar) return;
    if (confirmar.tipo === "PROMOVER") { setConfirmar(null); return ejecutar(() => promoverGuardian(staff.vinculo_id!)); }
    if (confirmar.tipo === "REVOCAR") { setConfirmar(null); return ejecutar(() => revocarGuardian(staff.vinculo_id!)); }
    if (confirmar.tipo === "SUSPENDER") { const m = confirmar.motivo.trim() || undefined; setConfirmar(null); return ejecutar(() => suspenderStaff(staff.vinculo_id!, m)); }
    if (confirmar.tipo === "RETIRAR") { const m = confirmar.motivo?.trim() || undefined; setAccionando(true); setError(null); const res = await retirarStaff(staff.vinculo_id!, m); setAccionando(false); if (!res.ok) return setError(res.error); setConfirmar(null); router.push("/panel/staff"); }
  }
  async function onTrasladar() {
    if (!destino) return;
    ejecutar(() => trasladarStaff(staff.vinculo_id!, destino));
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-6 sm:px-10 lg:max-w-4xl">

      {confirmar ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <p className="text-[14px] font-bold text-text">
              {confirmar.tipo === "PROMOVER" ? `Dar perfil Guardian a ${staff.nombre}` :
               confirmar.tipo === "REVOCAR" ? `Quitar perfil Guardian a ${staff.nombre}` :
               confirmar.tipo === "SUSPENDER" ? `Suspender a ${staff.nombre}` :
               `Eliminar acceso de ${staff.nombre}`}
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              {confirmar.tipo === "PROMOVER" ? "Podr? administrar toda su sede." :
               confirmar.tipo === "REVOCAR" ? "Perder? los permisos de Guardian." :
               confirmar.tipo === "SUSPENDER" ? "Puedes indicar un motivo opcional." :
               "Pierde el acceso al instante. Su historial se conserva."}
            </p>
            {confirmar.tipo === "SUSPENDER" || confirmar.tipo === "RETIRAR" ? (
              <label className="mt-3 block text-[11px] font-semibold text-text-faint">Motivo (opcional)
                <textarea value={confirmar.motivo ?? ""} onChange={(e)=>setConfirmar(confirmar ? { ...confirmar, motivo: e.target.value } : confirmar)} className="mt-1 min-h-[72px] w-full rounded-xl border border-border bg-bg p-2.5 text-[12.5px] text-text outline-none focus:border-accent/60" maxLength={300} />
              </label>
            ) : null}
            <div className="mt-4 flex gap-2 justify-end">
              <Button size="sm" variant="ghost" onClick={() => setConfirmar(null)}>Cancelar</Button>
              <Button size="sm" variant={confirmar.tipo === "RETIRAR" || confirmar.tipo === "SUSPENDER" ? "danger" : "primary"} loading={accionando} onClick={ejecutarConfirmado}>Confirmar</Button>
            </div>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mb-4 text-[12.5px] font-semibold text-danger">
          {error}
        </p>
      ) : null}

      {/* ── Ficha ─────────────────────────────────────────────────────── */}
      <Card className="mb-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[16px] font-bold text-text">{staff.nombre}</p>
              {staff.es_guardian ? <Badge tone="accent">GUARDIAN</Badge> : null}
              {staff.nivel ? <Badge tone="neutral">{staff.nivel}</Badge> : null}
            </div>
            <p className="mt-1 text-[12.5px] text-text-faint">
              {staff.especialidad ?? "Sin profesión definida"}
            </p>
          </div>
          <Badge tone={ESTADO_TONO[staff.estado ?? "ACTIVO"]}>{staff.estado}</Badge>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border-subtle pt-4 text-[12.5px]">
          <div>
            <dt className="text-text-faint">Teléfono</dt>
            <dd className="mt-0.5 font-semibold text-text">{staff.telefono ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-text-faint">Correo</dt>
            <dd className="mt-0.5 truncate font-semibold text-text">{staff.email ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-text-faint">Sede</dt>
            <dd className="mt-0.5 font-semibold text-text">{staff.sede_nombre ?? "Sin sede asignada"}</dd>
          </div>
          <div>
            <dt className="text-text-faint">Ingresó</dt>
            <dd className="mt-0.5 font-semibold text-text">
              {staff.fecha_ingreso
                ? new Date(staff.fecha_ingreso).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" })
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-text-faint">Comisión</dt>
            <dd className="mt-0.5 font-semibold text-text">
              {staff.comision_pct != null ? `${staff.comision_pct}%` : "Sin definir"}
            </dd>
          </div>
        </dl>
        {permisos.suspenderStaff ? (
          <p className="mt-3 text-[11px] text-text-faint">
            Configurar comisiones vive en el módulo de Finanzas (2.10) — aquí solo se muestra.
          </p>
        ) : null}
      </Card>

      {/* ── Rol en el equipo (migración 158/159) ───────────────────────── */}
      <Card className="mb-6">
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="text-[13px] font-bold text-text">Rol en el equipo</p>
          <Badge tone={rolEquipo === "BARBER" ? "neutral" : "accent"}>{ETIQUETA_ROL[rolEquipo].toUpperCase()}</Badge>
        </div>
        <p className="text-[12px] text-text-faint">
          {rolEquipo === "BUSINESS_OWNER"
            ? "Es el propietario del negocio. Su perfil profesional (si atiende) se activa o desactiva desde el Resumen."
            : rolEquipo === "BUSINESS_ADMIN"
              ? DESCRIPCION_ROL.BUSINESS_ADMIN
              : rolEquipo === "ADMIN_BARBER"
                ? DESCRIPCION_ROL.ADMIN_BARBER
                : DESCRIPCION_ROL.BARBER}
        </p>
        {puedeCambiarRol ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
            <select
              value={rolNuevo}
              onChange={(e) => setRolNuevo(e.target.value as RolAsignable)}
              aria-label="Nuevo rol"
              className="h-9 flex-1 rounded-lg border border-border bg-bg px-2 text-[12px] text-text outline-none focus:border-accent/60"
            >
              {ROLES_ASIGNABLES.map((r) => {
                // Pasar a un rol que atiende ocupa un cupo: no se ofrece si no hay (la base de datos igual lo rechaza).
                const sinCupo = rolConsumeCupo(r) && !rolConsumeCupo(rolActual) && sinCupoDisponible;
                return (
                  <option key={r} value={r} disabled={sinCupo}>
                    {ETIQUETA_ROL[r]}
                    {sinCupo ? " — sin cupo en tu plan" : ""}
                  </option>
                );
              })}
            </select>
            <Button
              size="sm"
              variant="secondary"
              loading={accionando}
              disabled={rolNuevo === rolActual}
              onClick={() => ejecutar(() => cambiarRolEquipo(staff.vinculo_id!, rolNuevo))}
            >
              Cambiar rol
            </Button>
            <p className="w-full text-[11.5px] text-text-faint">{DESCRIPCION_ROL[rolNuevo]}</p>
          </div>
        ) : null}
      </Card>

      {bloqueServicios}

      {bloqueHorario}

      {/* ── Acciones ──────────────────────────────────────────────────── */}
      {(permisos.promoverGuardian || permisos.suspenderStaff || permisos.retirarStaff) && !retirado ? (
        <Card className="mb-6">
          <p className="mb-3 text-[13px] font-bold text-text">Acciones</p>
          <div className="flex flex-wrap gap-2">
            {activo && permisos.promoverGuardian && !staff.es_guardian ? (
              <Button size="sm" variant="secondary" loading={accionando} onClick={onPromover}>
                Promover a Guardian
              </Button>
            ) : null}
            {permisos.revocarGuardian && staff.es_guardian ? (
              <Button size="sm" variant="secondary" loading={accionando} onClick={onRevocar}>
                Quitar perfil Guardian
              </Button>
            ) : null}
            {activo && permisos.suspenderStaff ? (
              <Button size="sm" variant="secondary" loading={accionando} onClick={onSuspender}>
                Suspender
              </Button>
            ) : null}
            {suspendido && permisos.reactivarStaff ? (
              <Button size="sm" variant="secondary" loading={accionando} onClick={onReactivar}>
                Reactivar
              </Button>
            ) : null}
            {permisos.retirarStaff ? (
              <Button size="sm" variant="danger" loading={accionando} onClick={onRetirar}>
                Eliminar acceso
              </Button>
            ) : null}
          </div>

          {activo && permisos.trasladarStaff && otrasSedes.length > 0 ? (
            <div className="mt-3 flex items-center gap-2 border-t border-border-subtle pt-3">
              <select
                value={destino}
                onChange={(e) => setDestino(e.target.value)}
                className="h-9 flex-1 rounded-lg border border-border bg-bg px-2 text-[12px] text-text outline-none focus:border-accent/60"
              >
                <option value="">Trasladar a...</option>
                {otrasSedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="secondary" disabled={!destino} loading={accionando} onClick={onTrasladar}>
                Trasladar
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {suspendido ? (
        <Card className="mb-6 border-danger/30 bg-danger-soft">
          <p className="text-[12.5px] text-text-muted">
            Este Staff no puede acceder ni operar hasta que lo reactives. Su historial y su
            Nivel se conservan intactos.
          </p>
        </Card>
      ) : null}

      {/* ── Historial (solo Barbería — RLS ya lo filtra igual) ───────────── */}
      {permisos.suspenderStaff ? (
        <section>
          <h2 className="font-display mb-3 text-[15px] font-bold uppercase text-text">Historial</h2>
          {historial.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-text-faint">
              Todavía no hay eventos registrados para este Staff.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {historial.map((ev) => (
                <li key={ev.id} className="rounded-2xl border border-border-subtle bg-surface p-3.5">
                  <p className="text-[13px] font-semibold text-text">
                    {ETIQUETA_ACCION[ev.accion] ?? ev.accion}
                  </p>
                  <p className="mt-0.5 text-[11px] text-text-faint">
                    {new Date(ev.createdAt).toLocaleString("es-CO", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                  {ev.motivo ? <p className="mt-1 text-[12px] text-text-muted">Motivo: {ev.motivo}</p> : null}
                  {ev.accion === "STAFF_NIVEL_CONSOLIDADO" ? (
                    <p className="mt-1 text-[12px] text-text-muted">
                      {(ev.payloadDespues as { nivel?: string; puntaje_final?: number } | null)?.nivel} —{" "}
                      {(ev.payloadDespues as { nivel?: string; puntaje_final?: number } | null)?.puntaje_final} pts
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </main>
  );
}
