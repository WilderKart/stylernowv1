// Sincroniza el roadmap: valida los JSON fuente, calcula la preparación (calcular.mjs) y regenera TODAS las vistas derivadas.
// Fuente única de verdad: capacidades, criterios, pruebas, hallazgos, tareas, decisiones, historial (.json). Nada derivado se edita a mano.
// Uso: node docs/roadmap_lanzamiento/herramientas/sincronizar.mjs            -> regenera estado_actual.json, .md y dashboard.html
//      node docs/roadmap_lanzamiento/herramientas/sincronizar.mjs --servir   -> además sirve el panel en http://127.0.0.1:4173 con botón «Actualizar»
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { calcular, METODO } from "./calcular.mjs";

const RAIZ = new URL("../", import.meta.url);
const leer = (f) => JSON.parse(readFileSync(new URL(f, RAIZ), "utf8"));
const escribir = (f, t) => writeFileSync(new URL(f, RAIZ), t);

const ESTADOS = ["Pendiente", "En análisis", "En desarrollo", "En validación", "En auditoría", "Bloqueado", "Pospuesto", "Aprobado", "Rechazado", "No aplica"];
const RESULTADOS = ["aprobada", "fallida", "parcial", "inestable", "no_ejecutada", "omitida"];

function cargar() {
  return { capacidades: leer("capacidades.json"), criterios: leer("criterios.json"), pruebas: leer("pruebas.json"), hallazgos: leer("hallazgos.json"), tareas: leer("tareas.json"), decisiones: leer("decisiones.json"), historial: leer("historial.json") };
}

function validar(d) {
  const errores = [];
  const ids = (xs) => new Set(xs.map((x) => x.id));
  const pr = ids(d.pruebas.pruebas), ha = ids(d.hallazgos.hallazgos), ta = ids(d.tareas.tareas), de = ids(d.decisiones.decisiones), mo = ids(d.capacidades.modulos);
  const unico = (nombre, xs) => { const s = new Set(); for (const x of xs) { if (s.has(x.id)) errores.push(`${nombre}: id repetido ${x.id}`); s.add(x.id); } };
  unico("pruebas", d.pruebas.pruebas); unico("hallazgos", d.hallazgos.hallazgos); unico("tareas", d.tareas.tareas); unico("capacidades", d.capacidades.capacidades); unico("criterios", d.criterios.criterios);
  for (const p of d.pruebas.pruebas) if (!RESULTADOS.includes(p.resultado)) errores.push(`${p.id}: resultado inválido ${p.resultado}`);
  for (const h of d.hallazgos.hallazgos) {
    if (!ESTADOS.includes(h.estado)) errores.push(`${h.id}: estado inválido ${h.estado}`);
    for (const e of h.evidencia ?? []) if (/^PR-/.test(e) && !pr.has(e)) errores.push(`${h.id}: evidencia inexistente ${e}`);
  }
  for (const t of d.tareas.tareas) {
    if (!ESTADOS.includes(t.estado)) errores.push(`${t.id}: estado inválido ${t.estado}`);
    for (const x of t.hallazgos ?? []) if (!ha.has(x)) errores.push(`${t.id}: hallazgo inexistente ${x}`);
    // Las dependencias externas (terceros, p. ej. «Abogado») van en texto libre; solo se validan las que son ids.
    for (const x of t.dependencias ?? []) if (/^(T-|AUD-|D-)[A-Z0-9-]+$/.test(x) && !ta.has(x) && !de.has(x) && !ha.has(x)) errores.push(`${t.id}: dependencia inexistente ${x}`);
  }
  for (const c of d.capacidades.capacidades) {
    if (!mo.has(c.modulo)) errores.push(`${c.id}: módulo inexistente`);
    for (const e of c.evidencias ?? []) if (!pr.has(e)) errores.push(`${c.id}: prueba inexistente ${e}`);
  }
  for (const k of d.criterios.criterios) for (const e of k.evidencias ?? []) if (!pr.has(e)) errores.push(`${k.id}: prueba inexistente ${e}`);
  return errores;
}

function hallazgosVista(d) { return d.hallazgos.hallazgos.map((h) => ({ ...h, evidencia: h.evidencia ?? [] })); }

function construir() {
  const d = cargar();
  const errores = validar(d);
  if (errores.length) { console.error(`✖ ${errores.length} error(es) de validación:\n- ${errores.join("\n- ")}`); process.exit(1); }
  const r = calcular({ ...d });
  const ahora = new Date().toISOString();
  const estado = {
    sincronizado: ahora, metodo: METODO, resultado: r,
    resumen: { tareas: d.tareas.tareas.length, hallazgos: d.hallazgos.hallazgos.length, pruebas: d.pruebas.pruebas.length, decisiones_abiertas: d.decisiones.decisiones.filter((x) => !["Resuelta", "Cerrada"].includes(x.estado)).length },
    aviso: "Archivo generado por herramientas/sincronizar.mjs. No editar a mano: cambia los JSON fuente y vuelve a sincronizar.",
  };
  escribir("estado_actual.json", `${JSON.stringify(estado, null, 2)}\n`);

  const abiertas = d.decisiones.decisiones.filter((x) => !["Resuelta", "Cerrada"].includes(x.estado));
  const fila = (x) => `| ${x.id} | ${x.titulo} | ${x.tipo} | ${x.estado} | ${x.detalle.replace(/\|/g, "/").replace(/\n/g, " ")} |`;
  escribir("decisiones_pendientes.md", [
    "# Decisiones y dependencias pendientes", "", `> Generado el ${ahora} por \`herramientas/sincronizar.mjs\` desde \`decisiones.json\`. No editar a mano.`, "",
    "Tipos: `bloqueante_actual`, `bloqueante_previo_lanzamiento`, `pospuesto`, `decision_propietario`, `tercero`.", "",
    "| ID | Decisión / dependencia | Tipo | Estado | Detalle |", "|---|---|---|---|---|", ...abiertas.map(fila), "",
    "## Ya resueltas o cerradas", "", ...d.decisiones.decisiones.filter((x) => !abiertas.includes(x)).map((x) => `- **${x.id}** ${x.titulo} — ${x.estado} (${x.fecha})`), "",
  ].join("\n"));

  escribir("historial.md", [
    "# Historial del programa", "", `> Generado el ${ahora} desde \`historial.json\`. Se agrega con eventos nuevos al final del JSON; nunca se reescribe.`, "",
    ...[...d.historial.eventos].sort((a, b) => b.fecha.localeCompare(a.fecha)).map((e) => `- **${e.fecha}** · _${e.tipo}_ · **${e.titulo}** — ${e.detalle}${e.evidencia?.length ? ` (evidencia: ${e.evidencia.join(", ")})` : ""}`), "",
  ].join("\n"));

  const i = r.indicadores;
  escribir("criterios_lanzamiento.md", [
    "# Criterios de lanzamiento", "", `> Generado el ${ahora}. Método ${METODO.version}. Los porcentajes se derivan de los JSON; nadie los escribe.`, "",
    "## Lo que se exige antes de abrir al público", "",
    "- Cero P0 y cero P1 abiertos que bloqueen el lanzamiento (compuertas abajo).", "- MFA obligatorio y probado para la cuenta SuperAdmin (decisión D-03; no implementado todavía).",
    "- Respaldos programados, cifrados, con copia fuera del equipo y restauración repetida (no basta una prueba).", "- Plan de Vercel que permita uso comercial confirmado por el propietario.",
    "- Pagos reales probados con aprobación, rechazo y reembolso en entorno aprobado; facturación con proveedor real o decisión expresa de no facturar.",
    "- Textos legales revisados por un abogado; carga y recuperación probadas; piloto controlado sin incidentes graves.",
    "- Una **nueva auditoría independiente** sin hallazgos P0/P1. Hasta entonces StylerNow **no** se declara listo para producción.", "",
    "## Compuertas aplicadas ahora", "", ...(r.compuertas_aplicadas.length ? r.compuertas_aplicadas.map((c) => `- ${c.texto} Hallazgos: ${c.hallazgos.join(", ")}.`) : ["- Ninguna."]), "",
    "## Preparación actual", "", `**${i.preparacion_lanzamiento} %** (sin compuertas: ${i.preparacion_sin_compuertas} %).`, "",
    "| Dimensión | Peso | Cumplimiento | Aporta |", "|---|---|---|---|", ...r.dimensiones.map((x) => `| ${x.nombre} | ${x.peso} | ${x.valor} % | ${x.aporta} |`), "",
    "## Reglas del método", "", ...METODO.reglas.map((x) => `- ${x}`), "",
  ].join("\n"));

  // Panel interactivo autocontenido.
  const datos = {
    sincronizado: ahora, metodo: METODO, resultado: r,
    hallazgos: hallazgosVista(d), tareas: d.tareas.tareas, fases: r.fases, decisiones: d.decisiones.decisiones, pruebas: d.pruebas.pruebas, historial: d.historial.eventos,
  };
  const plantilla = readFileSync(new URL("herramientas/plantilla_dashboard.html", RAIZ), "utf8");
  escribir("dashboard.html", plantilla.replace("/*__DATOS__*/null", JSON.stringify(datos).replace(/</g, "\\u003c")));
  console.log(`✔ Sincronizado ${ahora}\n  Preparación ${i.preparacion_lanzamiento} % (sin compuertas ${i.preparacion_sin_compuertas} %) · validación ${i.validacion_funcional} % · seguridad ${i.seguridad} %\n  Hallazgos abiertos P0 ${i.hallazgos_abiertos.P0} · P1 ${i.hallazgos_abiertos.P1} · P2 ${i.hallazgos_abiertos.P2} · P3 ${i.hallazgos_abiertos.P3}\n  Advertencias de evidencia: ${r.advertencias.length}`);
}

construir();

if (process.argv.includes("--servir")) {
  const servidor = createServer((req, res) => {
    if (req.url === "/refrescar") { try { construir(); } catch (e) { res.writeHead(500); return res.end(String(e)); } }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(readFileSync(new URL("dashboard.html", RAIZ)));
  });
  servidor.listen(4173, "127.0.0.1", () => console.log("Panel en http://127.0.0.1:4173 (GET /refrescar vuelve a sincronizar)"));
}
