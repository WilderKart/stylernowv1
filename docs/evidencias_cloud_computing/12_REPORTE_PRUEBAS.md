# 12 · Reporte de pruebas

Fecha: 2026‑12‑06 · Commit base `20a52a9` · Entorno: Windows 11, Docker Desktop, Supabase CLI 2.106.0, base **local** `sn-fase0` (224 migraciones, sin datos reales). Sin producción, sin proveedores externos, sin costos.

| Prueba | Comando | Resultado | Nota |
|---|---|---|---|
| Tipos | `npx tsc --noEmit` (árbol principal, mismo commit) | Sin errores | Ejecutada el 2026‑12‑06 antes de crear la rama |
| Unitarias | `npx vitest run` (árbol principal, mismo commit) | 58 archivos pasan, 4 omitidos; 495 pasan, 30 omitidas | Integración de pagos omitida |
| SQL aislamiento cross‑tenant | `psql … < tests/sql/rls_cross_tenant.sql` | Aprobada | log en `evidencias/` |
| SQL regresión de seguridad | `… seguridad_regresion.sql` | Aprobada | |
| SQL límites de plan | `… limites_plan_156.sql` | Aprobada | |
| SQL registro | `… registro_pendiente_127.sql` | Aprobada | |
| SQL aislamiento multiempresa | `… aislamiento_multiempresa.sql` | **Falló tras 12 OK** (`CHECKIN_SOLO_EL_DIA_DE_LA_CITA`) | Desajuste del fixture; resto sin ejecutar |
| Vista de uso (borrador) | creación en transacción con `ROLLBACK` | Compila; 0 filas | No aplicada |
| ESLint | — | **NO EJECUTADA** | No se priorizó en esta fase |
| E2E (Playwright) | — | **NO EJECUTADA** | Requiere build y entorno E2E |
| Carga | — | **NO EJECUTADA** | Sin autorización ni plan de pago; ver 05 |
| Compatibilidad de dispositivos | — | **NO EJECUTADA** | Ver 09 |

Nota: el stack local no pudo iniciar su runtime de funciones edge por un error de certificado al descargar un módulo; se arrancó excluyendo ese servicio, que no interviene en las pruebas SQL. Las pruebas las ejecutó el mismo agente que prepara el expediente; no hay verificación independiente todavía.
