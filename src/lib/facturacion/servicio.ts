/**
 * Worker fiscal. No conoce Supabase ni al proveedor concreto (se le inyectan), para poder probar timeouts, envíos inciertos y
 * repeticiones. Regla de oro: si no se SABE que el envío no salió, se consulta antes de volver a transmitir.
 */
import { problemaDeArchivo, rutaArchivo, sha256 } from "./archivos";
import { EmisionNoTraducible, type ClaseArchivo, type Emision, type EntornoFiscal, type ProveedorFacturacion, type ResultadoProveedor } from "./tipos";

export interface DocumentoTomado {
  id: string;
  negocio_id: string;
  estado: "PENDIENTE" | "EN_VALIDACION" | "INCIERTA" | "VALIDADA";
  lease_token: string | null;
  emision: Emision | null;
  cufe: string | null;
  proveedor_ref: string | null;
  transmitido_at: string | null;
  xml_ruta: string | null;
  adjunto_ruta: string | null;
  pdf_ruta: string | null;
}

export interface ResultadoRegistro {
  estado: "VALIDADA" | "RECHAZADA" | "EN_VALIDACION" | "INCIERTA" | "REVISION_MANUAL" | "ERROR_NO_RECUPERABLE" | "PENDIENTE";
  cufe?: string | null;
  proveedor_ref?: string | null;
  motivo?: string;
  respuesta?: unknown;
  reintentar_en_seg?: number;
  sin_documento?: boolean;
}

export interface Repositorio {
  tomar(proveedor: string, entorno: EntornoFiscal, limite: number): Promise<DocumentoTomado[]>;
  /** reservar = false: arma el modelo sin consumir número ni fijar proveedor. */
  preparar(id: string, lease: string, proveedor: string, reservar: boolean): Promise<{ ok: true; emision: Emision } | { ok: false; motivo: string }>;
  marcarTransmision(id: string, lease: string, payload: unknown): Promise<void>;
  resultado(id: string, lease: string, r: ResultadoRegistro): Promise<string>;
  pausar(motivo: string): Promise<void>;
  pendientesArchivos(proveedor: string, entorno: EntornoFiscal, limite: number): Promise<DocumentoTomado[]>;
  guardarArchivo(id: string, clase: ClaseArchivo, ruta: string, contenido: Buffer, tipo: string, hash: string): Promise<void>;
}

/** Margen tras un envío incierto antes de aceptar un "no existe" y reenviar con el MISMO número y uuid. */
export const MARGEN_NO_ENCONTRADO_MS = 15 * 60_000;

export function traducirResultado(r: ResultadoProveedor, contexto: { fase: "EMITIR" | "CONSULTAR"; transmitidoAt: string | null; ahora: number }): ResultadoRegistro {
  const base = { cufe: r.cufe ?? null, proveedor_ref: r.proveedorRef ?? null, motivo: r.motivo, respuesta: r.respuesta, reintentar_en_seg: r.reintentarEnSeg };
  switch (r.estado) {
    case "VALIDADA":
      return r.cufe ? { ...base, estado: "VALIDADA" } : { ...base, estado: "INCIERTA", motivo: "VALIDADA_SIN_CUFE" };
    case "RECHAZADA":
      return { ...base, estado: "RECHAZADA" };
    case "EN_VALIDACION":
      return { ...base, estado: "EN_VALIDACION", reintentar_en_seg: r.reintentarEnSeg ?? 180 };
    case "NO_TRANSMITIDO":
      return { ...base, estado: contexto.fase === "EMITIR" ? "PENDIENTE" : "INCIERTA" };
    case "NO_ENCONTRADO": {
      const edad = contexto.transmitidoAt ? contexto.ahora - new Date(contexto.transmitidoAt).getTime() : 0;
      return edad >= MARGEN_NO_ENCONTRADO_MS
        ? { ...base, estado: "PENDIENTE", motivo: "NO_EXISTE_EN_PROVEEDOR_SE_REENVIA_MISMO_NUMERO", reintentar_en_seg: 30 }
        : { ...base, estado: "INCIERTA", motivo: "AUN_NO_APARECE", reintentar_en_seg: 300 };
    }
    case "PAUSAR":
      // No se sabe más que antes: al emitir no se procesó (credencial/cupo); al consultar sigue incierto.
      return { ...base, estado: contexto.fase === "EMITIR" ? "PENDIENTE" : "INCIERTA", reintentar_en_seg: 900 };
    case "REVISION":
      return { ...base, estado: "REVISION_MANUAL", sin_documento: contexto.fase === "EMITIR" && r.sinDocumento === true };
    default:
      return { ...base, estado: "INCIERTA" };
  }
}

export interface ResumenFiscal {
  tomados: number;
  validadas: number;
  rechazadas: number;
  pendientes: number;
  detenidos: number;
  archivos: number;
  errores: string[];
  pausada: boolean;
}

export async function procesarColaFiscal(
  deps: { repo: Repositorio; proveedor: ProveedorFacturacion; entorno: EntornoFiscal; enviarCorreoProveedor: boolean; ahora?: () => number; presupuestoMs?: number },
  limite = 10,
): Promise<ResumenFiscal> {
  const { repo, proveedor, entorno } = deps;
  const ahora = deps.ahora ?? Date.now;
  const resumen: ResumenFiscal = { tomados: 0, validadas: 0, rechazadas: 0, pendientes: 0, detenidos: 0, archivos: 0, errores: [], pausada: false };

  const fin = ahora() + (deps.presupuestoMs ?? 15_000);
  const docs = await repo.tomar(proveedor.nombre, entorno, limite);
  resumen.tomados = docs.length;

  for (const d of docs) {
    if (resumen.pausada || ahora() >= fin) break; // el lease vence solo; nada se transmite con la cola detenida o sin tiempo
    const lease = d.lease_token!;
    try {
      let r: ResultadoProveedor;
      let fase: "EMITIR" | "CONSULTAR" = "CONSULTAR";
      let emision = d.emision;
      let transmitidoAt = d.transmitido_at;

      if (d.estado === "PENDIENTE") {
        fase = "EMITIR";
        // Primero sin reservar: si el proveedor no puede traducirlo, no se consume número ni se fija proveedor.
        const ensayo = await repo.preparar(d.id, lease, proveedor.nombre, false);
        if (!ensayo.ok) {
          resumen.detenidos += 1;
          continue;
        }
        const opciones = { enviarCorreoProveedor: deps.enviarCorreoProveedor };
        try {
          proveedor.construir(ensayo.emision, opciones);
        } catch (e) {
          const motivo = e instanceof EmisionNoTraducible ? e.message : "ERROR_AL_CONSTRUIR";
          await repo.resultado(d.id, lease, { estado: "REVISION_MANUAL", motivo });
          resumen.detenidos += 1;
          continue;
        }
        const p = await repo.preparar(d.id, lease, proveedor.nombre, true);
        if (!p.ok) {
          resumen.detenidos += 1;
          continue;
        }
        emision = p.emision;
        const payload = proveedor.construir(emision, opciones);
        await repo.marcarTransmision(d.id, lease, payload);
        transmitidoAt = new Date(ahora()).toISOString();
        try {
          r = await proveedor.emitir(emision, payload);
        } catch {
          r = { estado: "INCIERTA", motivo: "SIN_RESPUESTA_DEL_PROVEEDOR" };
        }
      } else {
        if (!emision) {
          await repo.resultado(d.id, lease, { estado: "REVISION_MANUAL", motivo: "SIN_MODELO_DE_EMISION" });
          resumen.detenidos += 1;
          continue;
        }
        try {
          r = await proveedor.consultar(emision, { cufe: d.cufe, proveedorRef: d.proveedor_ref });
        } catch {
          r = { estado: "INCIERTA", motivo: "CONSULTA_SIN_RESPUESTA" };
        }
      }

      const final = await repo.resultado(d.id, lease, traducirResultado(r, { fase, transmitidoAt, ahora: ahora() }));
      if (final === "VALIDADA") {
        resumen.validadas += 1;
        if (r.archivos) resumen.archivos += await guardar(repo, d, emision!, r.cufe!, r.archivos, resumen);
      } else if (final === "RECHAZADA") resumen.rechazadas += 1;
      else if (final === "REVISION_MANUAL") resumen.detenidos += 1;
      else resumen.pendientes += 1;

      if (r.estado === "PAUSAR") {
        await repo.pausar(r.motivo ?? "PROVEEDOR_NO_AUTORIZA");
        resumen.pausada = true;
      }
    } catch (e) {
      resumen.errores.push(`${d.id}: ${e instanceof Error ? e.message : "error"}`.slice(0, 200));
    }
  }

  // Archivos faltantes de documentos ya validados: se descargan, NUNCA se vuelve a emitir.
  for (const d of await repo.pendientesArchivos(proveedor.nombre, entorno, limite)) {
    if (ahora() >= fin) break;
    if (!d.emision || !d.cufe) continue;
    const faltan = (["xml", "adjunto", "pdf"] as const).filter((c) => !d[`${c}_ruta`]);
    try {
      const archivos = await proveedor.archivos(d.emision, { cufe: d.cufe, proveedorRef: d.proveedor_ref }, [...faltan]);
      resumen.archivos += await guardar(repo, d, d.emision, d.cufe, archivos, resumen);
    } catch (e) {
      resumen.errores.push(`${d.id} archivos: ${e instanceof Error ? e.message : "error"}`.slice(0, 200));
    }
  }
  return resumen;
}

async function guardar(repo: Repositorio, d: DocumentoTomado, emision: Emision, cufe: string, archivos: Partial<Record<ClaseArchivo, Buffer>>, resumen: ResumenFiscal) {
  let n = 0;
  for (const [clase, contenido] of Object.entries(archivos) as [ClaseArchivo, Buffer][]) {
    if (!contenido || (d[`${clase}_ruta`] && clase !== "pdf")) continue;
    const problema = problemaDeArchivo(clase, contenido, emision, cufe);
    if (problema) {
      resumen.errores.push(`${d.id} ${clase}: ${problema}`);
      continue;
    }
    const { ruta, tipo } = rutaArchivo(d, emision, clase);
    try {
      await repo.guardarArchivo(d.id, clase, ruta, contenido, tipo, sha256(contenido));
      n += 1;
    } catch (e) {
      resumen.errores.push(`${d.id} ${clase}: ${e instanceof Error ? e.message : "no se pudo guardar"}`.slice(0, 200));
    }
  }
  return n;
}
