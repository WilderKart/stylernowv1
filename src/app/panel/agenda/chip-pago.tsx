"use client";

import { nivelCuenta, useSegundosRestantes, CuentaRegresiva } from "@/components/pagos/cuenta-regresiva";
import { formatoCuenta } from "@/lib/pagos-directos/odometro";
import { formatCOP } from "@/lib/utils";
import Link from "next/link";
import type { CitaAgenda } from "./actions";

const COLOR = { normal: "text-accent", advertencia: "text-[#b45309]", alerta: "text-danger" } as const;

/**
 * Marca compacta de «comprobante por confirmar» dentro de una tarjeta de la agenda (PC y móvil). Las tarjetas son un solo botón
 * (abren el detalle), así que aquí no hay enlaces: el botón «Revisar» está en el detalle de la cita. Solo existe para quien puede
 * verificar pagos (la base decide); un barbero nunca recibe estos datos.
 */
export function ChipPagoAgenda({ cita, variante = "texto" }: { cita: CitaAgenda; variante?: "texto" | "odometro" }) {
  const p = cita.pagoPorVerificar;
  if (!p) return null;
  return <ChipInterno p={p} variante={variante} />;
}

function ChipInterno({ p, variante }: { p: NonNullable<CitaAgenda["pagoPorVerificar"]>; variante: "texto" | "odometro" }) {
  const { segundos } = useSegundosRestantes(p.venceMs, p.ahoraServidorMs);
  const nivel = nivelCuenta("barberia", segundos);
  if (variante === "odometro") {
    return (
      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold" data-testid="chip-pago-agenda">
        <span className={COLOR[nivel]}>{p.requiereRevisionMonto ? "Revisar monto" : "Por confirmar"}</span>
        <CuentaRegresiva expiraMs={p.venceMs} ahoraServidorMs={p.ahoraServidorMs} variante="barberia" compacta />
        <span className="font-semibold text-text-muted">{formatCOP(p.montoReportado)}</span>
      </span>
    );
  }
  return (
    <span className={`block truncate text-[10px] font-bold ${COLOR[nivel]}`} data-testid="chip-pago-agenda">
      {p.requiereRevisionMonto ? "Revisar monto" : "Por confirmar"} · {formatoCuenta(segundos)}
    </span>
  );
}

/** Bloque completo para el detalle de la cita: cliente, importe, tiempo restante y botón «Revisar». */
export function BloquePagoDetalle({ cita }: { cita: CitaAgenda }) {
  const p = cita.pagoPorVerificar;
  if (!p) return null;
  return (
    <div className="mt-3 flex flex-col gap-2 border-2 border-ink bg-surface p-3" data-testid="bloque-pago-detalle">
      <p className="m-0 text-[12.5px] font-bold">
        {p.requiereRevisionMonto ? "Comprobante con monto distinto: requiere revisión del propietario" : "Comprobante recibido: falta confirmar el ingreso del dinero"}
      </p>
      <p className="m-0 text-[12px] text-text-muted">
        {p.tipoPago === "TOTAL" ? "Pago total" : "Anticipo"} informado: <b>{formatCOP(p.montoReportado)}</b>{p.sedeNombre ? ` · ${p.sedeNombre}` : ""}
      </p>
      <CuentaRegresiva expiraMs={p.venceMs} ahoraServidorMs={p.ahoraServidorMs} variante="barberia" compacta />
      <Link href={`/panel/pagos?pago=${p.pagoId}`} className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-ink px-4 text-[13px] font-bold">
        Revisar pago
      </Link>
    </div>
  );
}
