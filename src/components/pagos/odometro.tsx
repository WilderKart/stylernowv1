"use client";

import { FILAS, posicionInicial, siguientePosicion, recentrar } from "@/lib/pagos-directos/odometro";
import { useEffect, useState } from "react";
import estilos from "./odometro.module.css";

const FILAS_DIGITOS = Array.from({ length: FILAS }, (_, i) => i % 10);
const MS_ANIMACION = 520;

/** Una columna vertical de dígitos. Solo se anima la columna cuyo dígito cambió; el giro 0↔9 mueve una posición. */
function Columna({ digito }: { digito: number }) {
  const [pos, setPos] = useState(() => posicionInicial(digito));
  const [visto, setVisto] = useState(digito);
  const [sinTrans, setSinTrans] = useState(false);
  if (digito !== visto) {
    const r = siguientePosicion(pos, digito);
    setVisto(digito);
    setPos(r.pos);
    setSinTrans(!r.animar);
  }
  // Tras la animación se re-centra sin transición (no depende de transitionend: no se dispara con reducir movimiento ni en pestañas ocultas).
  useEffect(() => {
    if (pos >= 10 && pos < 20) return;
    const t = setTimeout(() => { setSinTrans(true); setPos((p) => recentrar(p)); }, MS_ANIMACION);
    return () => clearTimeout(t);
  }, [pos]);
  useEffect(() => {
    if (!sinTrans) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setSinTrans(false)));
    return () => cancelAnimationFrame(id);
  }, [sinTrans]);
  return (
    <span className={estilos.col} aria-hidden="true">
      <span className={`${estilos.pista} ${sinTrans ? estilos.sinTrans : ""}`} style={{ ["--pos" as string]: pos }}>
        {FILAS_DIGITOS.map((d, i) => <span key={i} className={estilos.fila} style={{ display: "block" }}>{d}</span>)}
      </span>
    </span>
  );
}

/** Odómetro presentacional: recibe «MM:SS» (o «H:MM:SS»). Las columnas se identifican desde la derecha para que no se reinicien al cambiar el largo. */
export function Odometro({ texto, acento = "#ff7a1a", compacto = false }: { texto: string; acento?: string; compacto?: boolean }) {
  const chars = texto.split("");
  const n = chars.length;
  return (
    <span className={`${estilos.odo} ${compacto ? estilos.compacto : ""}`} style={{ ["--acento" as string]: acento }} aria-hidden="true">
      {chars.map((c, i) => {
        const clave = n - i; // posición desde la derecha: estable
        return c === ":" ? <span key={clave} className={estilos.sep}>:</span> : <Columna key={clave} digito={Number(c)} />;
      })}
    </span>
  );
}

export function BarraProgreso({ progreso, acento }: { progreso: number; acento: string }) {
  return (
    <div className={estilos.barra} aria-hidden="true">
      <div className={estilos.barraRelleno} style={{ width: `${Math.max(0, Math.min(1, progreso)) * 100}%`, background: acento }} />
    </div>
  );
}
