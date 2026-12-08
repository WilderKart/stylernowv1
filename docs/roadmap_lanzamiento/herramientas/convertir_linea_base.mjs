// Conversión ÚNICA de la línea base de la auditoría del 2026-12-05 (evidencias/matriz.mjs) a la fuente de datos del roadmap.
// Se conserva por trazabilidad: después de ejecutarse, la verdad vive en capacidades.json y criterios.json. No se vuelve a correr.
// Uso: node docs/roadmap_lanzamiento/herramientas/convertir_linea_base.mjs
import { writeFileSync } from "node:fs";
import { modulos, preparacion, seguridad } from "../../auditoria_produccion_2026_12_05/evidencias/matriz.mjs";

const AQUI = new URL("../", import.meta.url);
const salida = (f, o) => writeFileSync(new URL(f, AQUI), `${JSON.stringify(o, null, 2)}\n`);

// Evidencia de la línea base por módulo (ids de pruebas.json). Sin evidencia no hay validación: lo comprueba sincronizar.mjs.
const EV_MODULO = {
  "4.1": ["PR-017", "PR-005"], "4.2": ["PR-014", "PR-015", "PR-016", "PR-011"], "4.3": ["PR-012", "PR-011", "PR-017"],
  "4.4": ["PR-011", "PR-017"], "4.5": ["PR-011", "PR-012", "PR-029"], "4.6": ["PR-013", "PR-011", "PR-029"],
  "4.7": ["PR-005", "PR-011"], "4.8": ["PR-017", "PR-029", "PR-018"], "4.9": ["PR-005", "PR-029"],
  "4.10": ["PR-005", "PR-017"], "4.11": ["PR-005", "PR-029"], "4.12": ["PR-017", "PR-007"], "4.13": ["PR-011", "PR-005"],
  "4.14": ["PR-011", "PR-012"],
};
const NOMBRES = {
  "4.1": "Autenticación y usuarios", "4.2": "Multiempresa y roles", "4.3": "Reservas y agenda", "4.4": "Servicios y catálogo",
  "4.5": "Planes y suscripciones", "4.6": "Pagos y finanzas", "4.7": "CRM", "4.8": "WhatsApp y notificaciones", "4.9": "IA",
  "4.10": "Tienda e inventario", "4.11": "Galerías e imágenes", "4.12": "Paneles y experiencia", "4.13": "Fidelización y comercio",
  "4.14": "Facturación propia",
};
const FALLIDAS = new Set(["Fotos de resultados", "Ganancias del personal", "Ingreso con Google"]);

const mods = [];
const caps = [];
let n = 0;
for (const [titulo, peso, hallazgos, lista] of modulos) {
  const codigo = titulo.split(" ")[0];
  const id = `M${codigo.split(".")[1].padStart(2, "0")}`;
  mods.push({ id, nombre: NOMBRES[codigo], peso, hallazgos: hallazgos === "—" ? [] : hallazgos.split(/,\s*/).map((h) => (h.startsWith("AUD-") ? h : `AUD-${h.padStart(2, "0")}`)) });
  for (const [nombre, impl, val] of lista) {
    n += 1;
    caps.push({
      id: `CAP-${String(n).padStart(3, "0")}`, modulo: id, nombre, implementacion: impl, validacion: val,
      estado: impl === 0 ? "No implementada" : FALLIDAS.has(nombre) && val === 0 ? (nombre === "Ingreso con Google" ? "Implementada" : "Fallida") : val === 1 ? "Validada" : val > 0 ? "Validación parcial" : "Implementada",
      evidencias: val > 0 ? EV_MODULO[codigo] : [], pospuesta: null, nota: null,
    });
  }
}
salida("capacidades.json", { version: 1, linea_base: "auditoria_produccion_2026_12_05", modulos: mods, capacidades: caps });

// Criterios de preparación: cada área de la auditoría pasa a una dimensión del método v1.
const DIMENSION = {
  "Seguridad": "seguridad", "Integridad de datos": "calidad", "Backend": "calidad", "Base de datos": "calidad",
  "RLS y aislamiento": "seguridad", "Autenticación y autorización": "seguridad", "Pagos": "financiera", "Webhooks": "financiera",
  "Infraestructura": "infraestructura", "Rendimiento": "infraestructura", "Escalabilidad": "infraestructura",
  "Copias y recuperación": "infraestructura", "Monitoreo": "infraestructura", "Registros": "infraestructura",
  "Manejo de errores": "calidad", "Pruebas unitarias": "calidad", "Pruebas E2E": "calidad", "Experiencia de usuario": "calidad",
  "Documentación": "cumplimiento", "Legal y privacidad": "cumplimiento", "Operación y soporte": "cumplimiento",
};
const EV_CRITERIO = [
  [/cabeceras/i, ["PR-022"]], [/secretos fuera/i, ["PR-008"]], [/l[ií]mite de intentos/i, ["PR-029"]], [/exclusi[oó]n de solapes/i, ["PR-012"]],
  [/claves for[aá]neas/i, ["PR-023"]], [/importes y roles/i, ["PR-013"]], [/compila/i, ["PR-007", "PR-001"]], [/unitarias en verde/i, ["PR-005"]],
  [/reconstruye desde cero/i, ["PR-010"]], [/registro de migraciones/i, ["PR-023"]], [/rls en todas/i, ["PR-023"]], [/matriz http/i, ["PR-014"]],
  [/rutas protegidas/i, ["PR-003"]], [/administraci[oó]n verificadas/i, ["PR-015"]], [/dise[nñ]o de importes/i, ["PR-013"]],
  [/firma e idempotencia/i, ["PR-013"]], [/despliegue, dominio/i, ["PR-022", "PR-027"]], [/disponibilidad de portada/i, ["PR-027"]],
  [/errores en sentry/i, ["PR-029"]], [/auditor[ií]a de acciones/i, ["PR-011"]], [/pantallas de error/i, ["PR-017"]],
  [/suite ejecutada/i, ["PR-017"]], [/tres tama[nñ]os/i, ["PR-017"]], [/accesibilidad b[aá]sica/i, ["PR-017"]], [/existe/i, ["PR-029"]],
  [/textos publicados/i, ["PR-029", "PR-004"]], [/soporte y pqrs/i, ["PR-029"]], [/tiempo de respuesta/i, ["PR-022"]],
  [/arquitectura sin estado/i, ["PR-023"]], [/herramientas de respaldo/i, ["PR-029"]], [/mínimo privilegio/i, ["PR-023"]], [/producci[oó]n igual/i, ["PR-010"]],
  [/matriz completa/i, ["PR-016"]], [/dependencias/i, ["PR-009"]], [/errores sin triar/i, ["PR-029"]], [/variables completas/i, ["PR-029"]],
  [/sin funciones principales/i, ["PR-017"]], [/bater[ií]a sql/i, ["PR-011"]], [/conciliaci[oó]n frecuente/i, ["PR-029"]],
  [/flujos de datos/i, ["PR-029"]], [/umbral|cobertura representativa/i, ["PR-006"]],
];
const evidenciaDe = (nombre) => EV_CRITERIO.find(([re]) => re.test(nombre))?.[1] ?? ["PR-029"];

const criterios = [];
let c = 0;
for (const [area, peso, lista] of preparacion) {
  for (const [nombre, valor] of lista) {
    c += 1;
    criterios.push({ id: `CRI-${String(c).padStart(3, "0")}`, dimension: DIMENSION[area], area, nombre, peso, valor, evidencias: valor > 0 ? evidenciaDe(nombre) : [], hallazgos: [], nota: null });
  }
}
// Los pesos de la auditoría son por área; se reparten entre sus criterios para que cada área conserve su peso total.
const porArea = new Map();
for (const k of criterios) porArea.set(k.area, (porArea.get(k.area) ?? 0) + 1);
for (const k of criterios) k.peso = +(k.peso / porArea.get(k.area)).toFixed(4);
// Seguridad: 20 controles con peso igual dentro de la dimensión seguridad (se suman a los criterios de seguridad de las áreas).
const EV_SEG = [
  [/rls en todas/i, ["PR-023"]], [/aislamiento entre negocios/i, ["PR-014"]], [/server actions de administraci/i, ["PR-015"]],
  [/resto de server/i, ["PR-016"]], [/search_path/i, ["PR-023"]], [/m[ií]nimo privilegio/i, ["PR-023"]], [/secretos/i, ["PR-008"]],
  [/cabeceras/i, ["PR-022"]], [/webhook/i, ["PR-013", "PR-028"]], [/importes/i, ["PR-013"]], [/l[ií]mite de intentos/i, ["PR-029"]],
  [/subida de archivos/i, ["PR-029"]], [/dependencias/i, ["PR-009"]],
];
for (const [nombre, valor] of seguridad) {
  c += 1;
  criterios.push({ id: `CRI-${String(c).padStart(3, "0")}`, dimension: "seguridad", area: "Controles de seguridad", nombre, peso: +(10 / seguridad.length).toFixed(4), valor, evidencias: valor > 0 ? (EV_SEG.find(([re]) => re.test(nombre))?.[1] ?? ["PR-029"]) : [], hallazgos: [], nota: null });
}
salida("criterios.json", { version: 1, linea_base: "auditoria_produccion_2026_12_05", criterios });
console.log(`módulos ${mods.length} · capacidades ${caps.length} · criterios ${criterios.length}`);
