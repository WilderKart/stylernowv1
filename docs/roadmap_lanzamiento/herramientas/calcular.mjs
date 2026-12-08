// Cálculo reproducible de la preparación para el lanzamiento (método v1). Función pura: mismos JSON → mismos números.
// Nadie escribe un porcentaje: se deriva de capacidades, criterios, pruebas y hallazgos.

export const METODO = {
  version: "v1",
  // Importancia para lanzar, no volumen de código. Suman 100.
  dimensiones: [
    { id: "validacion", nombre: "Validación funcional", peso: 20, fuente: "capacidades.json (validación de cada capacidad, ponderada por el peso del módulo)" },
    { id: "seguridad", nombre: "Seguridad", peso: 20, fuente: "criterios.json · dimensión seguridad" },
    { id: "calidad", nombre: "Calidad de software", peso: 15, fuente: "criterios.json · dimensión calidad" },
    { id: "infraestructura", nombre: "Infraestructura", peso: 15, fuente: "criterios.json · dimensión infraestructura" },
    { id: "financiera", nombre: "Operación financiera", peso: 15, fuente: "criterios.json · dimensión financiera" },
    { id: "cumplimiento", nombre: "Cumplimiento legal", peso: 10, fuente: "criterios.json · dimensión cumplimiento" },
    { id: "implementacion", nombre: "Implementación funcional", peso: 5, fuente: "capacidades.json (implementación, ponderada por módulo)" },
  ],
  // Compuertas: un P0 o P1 abierto en funciones que se lanzan limita el total, se hayan hecho las demás cosas bien o no.
  compuertas: [
    { severidad: "P0", maximo: 49, texto: "Con un P0 abierto la preparación no puede superar 49 %." },
    { severidad: "P1", maximo: 79, texto: "Con un P1 abierto que bloquea el lanzamiento no puede superar 79 %." },
  ],
  reglas: [
    "Una capacidad o criterio solo suma por encima de 0 si cita pruebas que existen; para valer 1 necesita al menos una prueba aprobada.",
    "Las pruebas hechas por quien implementó el cambio no cuentan hasta que otro agente las verifica (campo independiente).",
    "Las pruebas omitidas, no ejecutadas, simuladas o de solo lectura de código nunca cuentan como aprobadas.",
    "Una capacidad pospuesta por decisión del propietario sale del cálculo solo si cita esa decisión; sigue visible y no cuenta como completa.",
    "Un hallazgo solo pasa a Aprobado con revisor independiente distinto del implementador y una prueba posterior.",
    "Un problema nuevo baja el porcentaje; no hay valores manuales.",
  ],
};

const media = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const redondear = (x) => Math.round(x * 100);

// «independiente» no basta como casilla: exige un verificador declarado y distinto de quien ejecutó la prueba.
const esIndependiente = (p) => p.independiente === true && !!p.verificador && p.verificador !== p.ejecutor;

function evidenciaValida(ids, pruebas, exigeUno) {
  const ps = (ids ?? []).map((i) => pruebas.get(i)).filter(Boolean);
  const cuentan = ps.filter((p) => esIndependiente(p) && ["aprobada", "parcial", "inestable"].includes(p.resultado));
  if (exigeUno) return cuentan.some((p) => p.resultado === "aprobada");
  return cuentan.length > 0;
}

export function calcular({ capacidades, criterios, pruebas, hallazgos, tareas, decisiones }) {
  const advertencias = [];
  const mapaPruebas = new Map(pruebas.pruebas.map((p) => [p.id, p]));
  const decIds = new Set(decisiones.decisiones.map((d) => d.id));

  // Capacidades: valor efectivo tras exigir evidencia.
  const modulos = capacidades.modulos.map((m) => {
    const caps = capacidades.capacidades.filter((c) => c.modulo === m.id);
    const activas = caps.filter((c) => {
      if (!c.pospuesta) return true;
      if (!decIds.has(c.pospuesta)) advertencias.push(`${c.id}: pospuesta cita una decisión inexistente (${c.pospuesta}); se cuenta como no completa`);
      return !decIds.has(c.pospuesta);
    });
    const efectivas = activas.map((c) => {
      let v = c.validacion;
      if (v > 0 && !evidenciaValida(c.evidencias, mapaPruebas, v === 1)) {
        advertencias.push(`${c.id} «${c.nombre}»: validación ${v} sin prueba independiente suficiente; cuenta 0`);
        v = 0;
      }
      return { ...c, validacionEfectiva: v };
    });
    const impl = media(efectivas.map((c) => c.implementacion));
    const val = media(efectivas.map((c) => c.validacionEfectiva));
    return { ...m, capacidades: efectivas, pospuestas: caps.length - activas.length, implementacion: impl, validacion: val, terminado: impl >= 0.9 && val >= 0.7 };
  });
  const pesoTotal = modulos.reduce((s, m) => s + m.peso, 0);
  const implGlobal = modulos.reduce((s, m) => s + m.peso * m.implementacion, 0) / pesoTotal;
  const valGlobal = modulos.reduce((s, m) => s + m.peso * m.validacion, 0) / pesoTotal;
  const todasCaps = modulos.flatMap((m) => m.capacidades);
  const validadasCompletas = todasCaps.filter((c) => c.validacionEfectiva === 1).length;

  // Criterios por dimensión.
  for (const p of pruebas.pruebas) if (p.independiente && !esIndependiente(p)) advertencias.push(`${p.id}: marcada independiente sin verificador distinto del ejecutor; no cuenta`);
  // Un criterio que repite a otro (duplicado_de) no suma: evita contar dos veces la misma evidencia.
  const crit = criterios.criterios.filter((k) => !k.duplicado_de).map((k) => {
    let v = k.valor;
    if (v > 0 && !evidenciaValida(k.evidencias, mapaPruebas, v === 1)) {
      advertencias.push(`${k.id} «${k.nombre}»: valor ${v} sin prueba independiente suficiente; cuenta 0`);
      v = 0;
    }
    return { ...k, valorEfectivo: v };
  });
  const dimension = (id) => {
    const ks = crit.filter((k) => k.dimension === id);
    const peso = ks.reduce((s, k) => s + k.peso, 0);
    return { cumplimiento: ks.reduce((s, k) => s + k.peso * k.valorEfectivo, 0) / peso, criterios: ks };
  };
  const dims = METODO.dimensiones.map((d) => {
    if (d.id === "validacion") return { ...d, valor: valGlobal, contribuye: modulos };
    if (d.id === "implementacion") return { ...d, valor: implGlobal, contribuye: modulos };
    const x = dimension(d.id);
    return { ...d, valor: x.cumplimiento, contribuye: x.criterios };
  });
  const bruto = dims.reduce((s, d) => s + d.peso * d.valor, 0) / 100;

  // Compuertas por hallazgos abiertos que bloquean el lanzamiento.
  const abiertos = hallazgos.hallazgos.filter((h) => !["Aprobado", "No aplica"].includes(h.estado));
  // Un P0/P1 solo queda fuera de la compuerta si cita una decisión del propietario que existe y pospone el asunto; el texto libre no exime.
  const decPospuestas = new Set(decisiones.decisiones.filter((x) => ["Decidida", "Pospuesto deliberadamente"].includes(x.estado)).map((x) => x.id));
  const bloquea = (h) => {
    if (!h.exento_por) return true;
    if (decPospuestas.has(h.exento_por)) { advertencias.push(`${h.id} (${h.severidad}) exento de la compuerta por la decisión ${h.exento_por} del propietario`); return false; }
    advertencias.push(`${h.id}: exento_por cita una decisión que no está decidida ni pospuesta (${h.exento_por}); la compuerta sí aplica`);
    return true;
  };
  let tope = 1;
  const aplicadas = [];
  for (const c of METODO.compuertas) {
    const hs = abiertos.filter((h) => h.severidad === c.severidad && bloquea(h));
    if (hs.length) { tope = Math.min(tope, c.maximo / 100); aplicadas.push({ ...c, hallazgos: hs.map((h) => h.id) }); }
  }
  const preparacion = Math.min(bruto, tope);

  // Reglas de aprobación (nadie se autoaprueba).
  for (const h of hallazgos.hallazgos.filter((x) => x.estado === "Aprobado")) {
    if (!h.revisor_independiente || h.revisor_independiente === h.implementador || !(h.evidencia ?? []).length) advertencias.push(`${h.id}: Aprobado sin revisor independiente o sin evidencia posterior`);
  }
  for (const t of tareas.tareas.filter((x) => x.estado === "Aprobado")) {
    if (!t.verificador || t.verificador === t.ejecutor) advertencias.push(`${t.id}: Aprobada sin verificador independiente`);
  }

  // Fases.
  const fases = tareas.fases.map((f) => {
    const ts = tareas.tareas.filter((t) => t.fase === f.id);
    const cuenta = (e) => ts.filter((t) => t.estado === e).length;
    const aprobadas = cuenta("Aprobado") + cuenta("No aplica");
    const curso = ["En análisis", "En desarrollo", "En validación", "En auditoría"].reduce((s, e) => s + cuenta(e), 0);
    return {
      ...f, total: ts.length, aprobadas, en_curso: curso, bloqueadas: cuenta("Bloqueado"), pospuestas: cuenta("Pospuesto"), pendientes: cuenta("Pendiente"),
      avance: ts.length ? aprobadas / ts.length : 0, dependencias: [...new Set(ts.flatMap((t) => t.dependencias))],
      actualizado: ts.map((t) => t.actualizado).sort().at(-1) ?? null, responsables: [...new Set(ts.map((t) => t.responsable))],
    };
  });

  // Pruebas por categoría.
  const CATEGORIAS = [["unitaria", "Unitarias"], ["integracion", "Integración"], ["sql", "SQL"], ["e2e", "E2E"], ["autorizacion", "Autorización"], ["aislamiento", "Aislamiento multiempresa"], ["seguridad", "Seguridad"], ["build", "Build"], ["ci", "CI"], ["carga", "Carga"], ["recuperacion", "Recuperación"]];
  const categorias = CATEGORIAS.map(([id, nombre]) => {
    const ps = pruebas.pruebas.filter((p) => p.categoria === id);
    const n = (r) => ps.filter((p) => p.resultado === r).length;
    let estado = "no_ejecutada";
    if (ps.length) {
      if (n("aprobada") === ps.length) estado = "aprobada";
      else if (n("no_ejecutada") === ps.length) estado = "no_ejecutada";
      else if (n("omitida") === ps.length) estado = "omitida";
      else if (n("fallida") === ps.length) estado = "fallida";
      else if (n("inestable") && !n("fallida")) estado = "inestable";
      else estado = n("aprobada") ? "parcial" : "fallida";
    }
    const sinVerificar = ps.filter((p) => !p.independiente).length;
    return { id, nombre, estado, pruebas: ps.map((p) => p.id), aprobadas: n("aprobada"), fallidas: n("fallida"), inestables: n("inestable"), parciales: n("parcial"), no_ejecutadas: n("no_ejecutada"), omitidas: n("omitida"), sin_verificar: sinVerificar };
  });

  const sev = (s) => abiertos.filter((h) => h.severidad === s).length;
  return {
    metodo: METODO.version,
    indicadores: {
      preparacion_lanzamiento: redondear(preparacion), preparacion_sin_compuertas: redondear(bruto),
      desarrollo_funcional: redondear(implGlobal), validacion_funcional: redondear(valGlobal),
      seguridad: redondear(dims.find((d) => d.id === "seguridad").valor), calidad: redondear(dims.find((d) => d.id === "calidad").valor),
      infraestructura: redondear(dims.find((d) => d.id === "infraestructura").valor), operacion_financiera: redondear(dims.find((d) => d.id === "financiera").valor),
      cumplimiento_legal: redondear(dims.find((d) => d.id === "cumplimiento").valor),
      capacidades_validadas: validadasCompletas, capacidades_total: todasCaps.length,
      modulos_terminados: modulos.filter((m) => m.terminado).length, modulos_total: modulos.length,
      hallazgos_abiertos: { P0: sev("P0"), P1: sev("P1"), P2: sev("P2"), P3: sev("P3"), total: abiertos.length },
    },
    compuertas_aplicadas: aplicadas,
    dimensiones: dims.map((d) => ({ id: d.id, nombre: d.nombre, peso: d.peso, valor: redondear(d.valor), aporta: +(d.peso * d.valor).toFixed(1), fuente: d.fuente })),
    modulos: modulos.map((m) => ({ id: m.id, nombre: m.nombre, peso: m.peso, implementacion: redondear(m.implementacion), validacion: redondear(m.validacion), terminado: m.terminado, pospuestas: m.pospuestas, hallazgos: m.hallazgos, capacidades: m.capacidades.map((c) => ({ id: c.id, nombre: c.nombre, estado: c.estado, implementacion: c.implementacion, validacion: c.validacionEfectiva, evidencias: c.evidencias })) })),
    criterios: crit.map((k) => ({ id: k.id, dimension: k.dimension, area: k.area, nombre: k.nombre, peso: k.peso, valor: k.valorEfectivo, declarado: k.valor, evidencias: k.evidencias })),
    fases, categorias_pruebas: categorias, advertencias,
  };
}
