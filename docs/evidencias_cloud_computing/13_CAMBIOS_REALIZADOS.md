# 13 · Cambios realizados

Rama `audit/cloud-computing-evidence` en el worktree `C:/Users/karni/Documents/stylernow-evidencias-cloud` (creado desde `20a52a9`; el árbol principal y sus cambios sin commit no se tocaron). **Sin commit, sin push, sin despliegue, sin migraciones en producción.**

| Archivo | Motivo | Riesgo | Reversión |
|---|---|---|---|
| `docs/evidencias_cloud_computing/00…13` | Expediente técnico | Ninguno (solo documentación) | Borrar la carpeta o la rama/worktree |
| `docs/evidencias_cloud_computing/evidencias/sql_*.log` | Logs de pruebas SQL locales | Ninguno | Borrar |
| `docs/evidencias_cloud_computing/evidencias/uso_por_negocio_borrador.sql` | Borrador de medición por negocio | No aplicado; no es migración | Borrar |

**No se hicieron** cambios de código para bloquear funciones fuera del alcance (comisión, pasarelas, adicionales, IA, WhatsApp API): son decisiones del propietario (09, P‑07/P‑08) y la corrección de IA ya existe en la rama `fase0/retiro-creditos-ia`. Propuesta de bloqueo en servidor: rechazar en cada Server Action/RPC y disparador de `pago` por tipo/concepto, con prueba SQL, y fijar `comision_plataforma_pct = 0` con restricción.

**Base local:** se levantó la pila `sn-fase0` desde la carpeta temporal de la sesión; debe detenerse con `supabase stop --no-backup` al terminar.

**RUT, CIIU, responsabilidades, precios y régimen:** sin cambios.
