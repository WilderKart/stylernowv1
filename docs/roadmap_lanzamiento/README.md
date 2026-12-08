# Hoja de ruta al lanzamiento — StylerNow

Programa de remediación y preparación para el lanzamiento, iniciado el 2026‑12‑05 a partir de la auditoría integral del mismo día (`docs/auditoria_produccion_2026_12_05/`, dictamen **NO APTO**).

**StylerNow no se declara listo para producción hasta pasar una nueva auditoría independiente sin P0/P1.**

## Una sola fuente de verdad

Se editan **solo** estos JSON. Todo lo demás se genera.

| Fuente (editable) | Contenido |
|---|---|
| `capacidades.json` | 14 módulos y 103 capacidades (implementación y validación) |
| `criterios.json` | 94 criterios de preparación por dimensión |
| `pruebas.json` | Pruebas con resultado, quién las ejecutó y si las verificó un tercero |
| `hallazgos.json` | Hallazgos AUD‑xx con severidad, estado, responsable, revisor independiente |
| `tareas.json` | Fases 0–7 y sus tareas, con dependencias |
| `decisiones.json` | Decisiones del propietario y dependencias externas |
| `historial.json` | Línea de tiempo (solo se agregan eventos) |

| Derivado (no editar) | Cómo se genera |
|---|---|
| `estado_actual.json`, `decisiones_pendientes.md`, `historial.md`, `criterios_lanzamiento.md`, `dashboard.html` | `node docs/roadmap_lanzamiento/herramientas/sincronizar.mjs` |

`sincronizar.mjs` valida referencias (pruebas, hallazgos, tareas), calcula los porcentajes con `calcular.mjs` y regenera las vistas. Con `--servir` publica el panel en `http://127.0.0.1:4173`, donde el botón **Actualizar** vuelve a calcular.

## Cómo se calcula el porcentaje (método v1)

Pesos: validación funcional 20, seguridad 20, calidad 15, infraestructura 15, operación financiera 15, cumplimiento legal 10, implementación 5. Un P0 abierto limita el total a 49 % y un P1 bloqueante a 79 %. Una capacidad o criterio solo suma si cita una prueba **verificada por un tercero**; lo pospuesto, omitido, simulado o sin prueba posterior no cuenta; nadie se autoaprueba y no hay valores manuales. El porcentaje puede bajar. Detalle en `criterios_lanzamiento.md`.

La línea base histórica (46 % en la auditoría) usaba otro método y **no es comparable** con este.

## Estados

Pendiente · En análisis · En desarrollo · En validación · En auditoría · Bloqueado · Pospuesto · Aprobado · Rechazado · No aplica.
Un hallazgo o tarea pasa a **Aprobado** solo con un revisor distinto de quien lo implementó y una prueba posterior.

## Otros archivos

- `procedimientos/` — respaldo y recuperación, infraestructura y planes, negocios de demostración.
- `borradores/` — textos legales propuestos (no publicados).
- `evidencias/` — informes generados por las pruebas (restauración aislada).
- `herramientas/` — scripts: `sincronizar.mjs`, `calcular.mjs`, `ensayo-restauracion-aislada.mjs`, `convertir_linea_base.mjs` (uso único, histórico).

## Reglas de trabajo

Producción solo lectura por defecto; ninguna migración, despliegue, cambio de plan, cobro real ni borrado sin autorización explícita; trabajo en rama aparte; sin secretos en archivos ni informes.
