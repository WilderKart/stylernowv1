"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/card";
import { ArrowUpRight, CalendarDays, CalendarRange, EllipsisVertical, MapPin, Pencil } from "lucide-react";
import Link from "next/link";
import type { StaffItem } from "./actions";
import type { AutorizacionStaff } from "./lista-staff";

const ESTADO_ESTILO: Record<StaffItem["estado"], string> = {
  ACTIVO: "bg-success text-ink",
  SUSPENDIDO: "bg-danger text-ink",
  RETIRADO: "bg-border-subtle text-text-muted",
  INVITADO: "bg-border-subtle text-text-muted",
};

export function iniciales(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "?") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

function Foto({ item, className }: { item: StaffItem; className: string }) {
  return item.fotoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={item.fotoUrl} alt={`Foto de ${item.nombre}`} className={`${className} object-cover`} loading="lazy" />
  ) : (
    <span aria-hidden className={`${className} flex items-center justify-center bg-accent-soft font-bold text-accent`}>
      {iniciales(item.nombre)}
    </span>
  );
}

function MenuAcciones({ item }: { item: StaffItem }) {
  const enlace = "block rounded-lg px-3 py-2 text-[13px] font-semibold text-text hover:bg-border-subtle";
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Más acciones de ${item.nombre}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface text-text hover:border-accent/50"
      >
        <EllipsisVertical className="h-5 w-5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1.5">
        <Link href={`/panel/staff/${item.vinculoId}`} className={enlace}>
          Ver perfil y permisos
        </Link>
        <Link href={`/panel/staff/${item.vinculoId}#horario`} className={enlace}>
          Horario y servicios
        </Link>
        {item.sedeId ? (
          <Link href={`/panel/agenda?sede=${item.sedeId}`} className={enlace}>
            Abrir agenda de la sede
          </Link>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** Aviso legal solo cuando hay algo pendiente (no ocupa espacio si todo está en orden). */
function Pendiente({ a }: { a?: AutorizacionStaff }) {
  if (!a || a.tratamiento === "ACEPTA") return null;
  return (
    <span title="Falta la autorización de tratamiento de datos de esta persona" className="inline-flex items-center rounded-md bg-danger-soft px-2 py-1 text-[11px] font-bold text-danger">
      Datos pendientes
    </span>
  );
}

/**
 * Tarjeta del equipo para escritorio. Es un contenedor (`@container/c`): su composición depende del ancho de la
 * propia tarjeta, no del de la pantalla, así que se adapta sola cuando la cuadrícula pasa de 2 a 3 o 4 columnas.
 */
export function TarjetaStaff({ item, autorizacion }: { item: StaffItem; autorizacion?: AutorizacionStaff }) {
  const total = item.servicios.length;
  const detalle = `/panel/staff/${item.vinculoId}`;
  return (
    <article className="@container/c flex h-full flex-col rounded-3xl border border-border-subtle bg-surface p-4 shadow-sm @[26rem]/c:p-5">
      <div className="flex gap-4">
        <Foto
          item={item}
          className="h-24 w-20 shrink-0 rounded-2xl text-[22px] @[22rem]/c:h-32 @[22rem]/c:w-28 @[30rem]/c:h-40 @[30rem]/c:w-36 @[30rem]/c:text-[34px]"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-2">
            <Link href={detalle} className="group min-w-0">
              <h2 className="line-clamp-2 break-words text-[17px] font-extrabold leading-tight text-text @[22rem]/c:text-[20px] @[30rem]/c:truncate @[30rem]/c:text-[24px]" title={item.nombre}>
                {item.nombre}
              </h2>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`hidden rounded-md px-2.5 py-1.5 text-[11.5px] font-extrabold uppercase leading-none tracking-wide @[30rem]/c:inline-block ${ESTADO_ESTILO[item.estado]}`}>
                {item.estado}
              </span>
              <Link href={detalle} aria-label={`Abrir el perfil de ${item.nombre}`} className="hidden text-text-muted hover:text-accent @[22rem]/c:block">
                <ArrowUpRight className="h-5 w-5" aria-hidden />
              </Link>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="max-w-full truncate rounded-lg bg-border-subtle px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-wide text-text @[30rem]/c:text-[12.5px]" title={item.especialidad ?? undefined}>
              {item.especialidad ?? "Sin profesión"}
            </span>
            <span className={`rounded-md px-2 py-1 text-[10.5px] font-extrabold uppercase leading-none tracking-wide @[30rem]/c:hidden ${ESTADO_ESTILO[item.estado]}`}>
              {item.estado}
            </span>
            {item.esGuardian ? <Badge tone="accent">Guardian</Badge> : null}
          </div>

          <p className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-text @[30rem]/c:text-[14.5px]">
            <MapPin className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
            <span className="truncate">{item.sedeNombre ?? "Sin sede"}</span>
          </p>

          <div className="mt-3 hidden border-t border-border-subtle pt-3 @[30rem]/c:block">
            <Servicios servicios={item.servicios} total={total} />
          </div>
        </div>
      </div>

      <div className="mt-3 border-t border-border-subtle pt-3 @[30rem]/c:hidden">
        <Servicios servicios={item.servicios} total={total} />
      </div>

      {autorizacion && autorizacion.tratamiento !== "ACEPTA" ? (
        <div className="mt-3">
          <Pendiente a={autorizacion} />
        </div>
      ) : null}

      <div className="mt-auto flex items-center gap-2 pt-4">
        <Link
          href={item.sedeId ? `/panel/agenda?sede=${item.sedeId}` : "/panel/agenda"}
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-success/20 px-3 text-[12px] font-extrabold uppercase tracking-wide text-text hover:bg-success/30 @[26rem]/c:justify-start @[26rem]/c:text-[13px] @[34rem]/c:h-12 @[34rem]/c:text-[14px]"
        >
          <CalendarDays className="h-[18px] w-[18px] shrink-0" aria-hidden />
          <span className="truncate">
            Ver citas<span className="hidden @[26rem]/c:inline"> a clientes</span>
          </span>
        </Link>
        <Link
          href={`${detalle}#horario`}
          aria-label={`Horario de ${item.nombre}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface text-text hover:border-accent/50 @[34rem]/c:h-12 @[34rem]/c:w-12"
        >
          <CalendarRange className="h-5 w-5" aria-hidden />
        </Link>
        <Link
          href={detalle}
          aria-label={`Editar a ${item.nombre}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface text-text hover:border-accent/50 @[34rem]/c:h-12 @[34rem]/c:w-12"
        >
          <Pencil className="h-5 w-5" aria-hidden />
        </Link>
        <MenuAcciones item={item} />
      </div>
    </article>
  );
}

function Servicios({ servicios, total }: { servicios: string[]; total: number }) {
  const chip = "max-w-full truncate rounded-full border border-border-subtle bg-surface px-3 py-1 text-[12px] font-semibold text-text @[30rem]/c:text-[13.5px]";
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted @[30rem]/c:text-[12.5px]">Servicios asignados</p>
      {total === 0 ? (
        <p className="mt-1.5 text-[12.5px] text-text-faint">Sin servicios asignados</p>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className={chip} title={servicios[0]}>
            {servicios[0]}
          </span>
          {total > 1 ? (
            <span className={`${chip} hidden @[26rem]/c:inline-block`} title={servicios[1]}>
              {servicios[1]}
            </span>
          ) : null}
          {total > 1 ? (
            <span className={`${chip} @[26rem]/c:hidden`} title={servicios.slice(1).join(", ")}>
              +{total - 1}
            </span>
          ) : null}
          {total > 2 ? (
            <span className={`${chip} hidden @[26rem]/c:inline-block`} title={servicios.slice(2).join(", ")}>
              +{total - 2}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Fila compacta para la vista de lista. */
export function FilaStaff({ item, autorizacion }: { item: StaffItem; autorizacion?: AutorizacionStaff }) {
  const detalle = `/panel/staff/${item.vinculoId}`;
  return (
    <article className="flex items-center gap-4 rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-sm">
      <Foto item={item} className="h-14 w-14 shrink-0 rounded-xl text-[16px]" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={detalle} className="truncate text-[15px] font-extrabold text-text hover:text-accent">
            {item.nombre}
          </Link>
          <span className={`rounded-md px-2 py-0.5 text-[10.5px] font-extrabold uppercase ${ESTADO_ESTILO[item.estado]}`}>{item.estado}</span>
          {item.esGuardian ? <Badge tone="accent">Guardian</Badge> : null}
          <Pendiente a={autorizacion} />
        </div>
        <p className="mt-0.5 truncate text-[12.5px] text-text-muted">
          {item.especialidad ?? "Sin profesión"} · {item.sedeNombre ?? "Sin sede"}
        </p>
      </div>
      <p className="hidden min-w-0 max-w-[260px] flex-1 truncate text-[12.5px] text-text-muted xl:block" title={item.servicios.join(", ")}>
        {item.servicios.length > 0 ? item.servicios.join(" · ") : "Sin servicios asignados"}
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          href={item.sedeId ? `/panel/agenda?sede=${item.sedeId}` : "/panel/agenda"}
          className="flex h-10 items-center gap-2 rounded-xl bg-success/20 px-3 text-[12px] font-extrabold uppercase text-text hover:bg-success/30"
        >
          <CalendarDays className="h-4 w-4" aria-hidden />
          Ver citas
        </Link>
        <Link href={detalle} aria-label={`Editar a ${item.nombre}`} className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-subtle hover:border-accent/50">
          <Pencil className="h-4 w-4" aria-hidden />
        </Link>
        <MenuAcciones item={item} />
      </div>
    </article>
  );
}
