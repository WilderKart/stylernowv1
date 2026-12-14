# Bold API Link — resultados de pruebas

Fecha: 2026-12-14 · Rama `feat/pagos-bold`. **Nada de esto se ha ejecutado contra Bold real ni contra producción.** Estados: APROBADA / FALLIDA / BLOQUEADA (falta algo externo) / NO EJECUTADA.

## Entorno de las pruebas
- Base: copia desechable (`bold_scratch`) del Postgres local `supabase_db_sn-fase0` + migraciones 224–228. Descartable; no es producción ni el esquema exacto de producción (prod está en 221).
- Bold: **simulado** (fetch falso). No hay llaves de Bold en este equipo.

## Matriz

| # | Prueba | Cómo | Estado |
|---|---|---|---|
| 1 | Migración 228 aplica sin errores y su reversión funciona (y se puede reaplicar) | psql | APROBADA |
| 2 | 43 verificaciones SQL: bandera, autorización, precio del servidor, reutilización, enlace/ambiente, inmutabilidad, aprobación, idempotencia, doble cobro, rechazo tardío, libro informativo en pruebas, permisos `anon`/`authenticated`, RLS, simulado vs. negocio real, otro proveedor en proceso, huérfanos, consola y filtros, regresión MP | `tests/sql/pagos_bold_228.sql` | APROBADA (43/43) |
| 3 | Firma `x-bold-signature` (HMAC-SHA256 sobre Base64, llave vacía / secreta, alterada, ausente, mayúsculas) | `tests/pagos-bold.test.ts` | APROBADA |
| 4 | Cliente API: URL base constante, `x-api-key`, `amount_type CLOSE` COP, sin `expiration_date`, validaciones, sin llave, estados, `is_sandbox` nulo | idem | APROBADA |
| 5 | Confirmación: PAID válido, monto/moneda/ambiente/enlace distintos → revisión, estados ACTIVE/PROCESSING/REJECTED/CANCELLED/EXPIRED | idem | APROBADA |
| 6 | Webhook: llave según el registro, firma falsa, llave vacía en cobro real, cobro desconocido, 503 sin secreto, idempotencia, 200 inmediato, VOID, fallo transitorio, 400/413/500 | idem | APROBADA |
| 7 | Seguridad: sin `NEXT_PUBLIC_BOLD`, sin `BOLD_ENVIRONMENT`/`BOLD_API_BASE_URL`, llaves solo en servidor, sin logs de secretos | idem + `check:bundle` | APROBADA |
| 8 | Regresión Mercado Pago: archivos intactos, `crearPreferenciaDePago` rechaza BOLD, `aplicar_evento_pago` sigue guardando `MERCADOPAGO` | unitaria + SQL | APROBADA |
| 9 | Suite completa `vitest` (67 archivos, 582 pruebas; 4 archivos omitidos por requerir Docker/`WEBHOOK_INT`) | `npx vitest run` | APROBADA |
| 10 | `tsc` (sin errores nuevos; los `PageProps/LayoutProps` preexistentes requieren `next typegen`), `eslint` (0 errores), `check:auth`, `next build`, `check:bundle` | CLI | APROBADA |
| 11 | `check:paridad` de migraciones | CLI | NO EJECUTADA (compara contra la base local equivocada de este worktree) |
| 12 | Llamada real a `GET /payment_methods`, `POST /online/link/v1`, `GET /online/link/v1/{id}` con llaves de pruebas | — | BLOQUEADA (faltan llaves de pruebas en este equipo) |
| 13 | Campos reales de la respuesta (`is_sandbox`, `total`, `transaction_id`, `payment_method`, `currency`) | — | BLOQUEADA (se leen de forma defensiva; confirmar en la primera ejecución real) |
| 14 | Pago manual en el checkout de Bold con tarjeta y PSE de prueba | — | BLOQUEADA |
| 15 | «Probar el webhook» de Bold contra `https://app.stylernow.com/api/webhooks/bold` | — | BLOQUEADA (requiere desplegar y aplicar 228 en producción: pendiente de autorización) |
| 16 | Prueba E2E de navegador del modal (apertura de pestaña, sondeo, estados) | — | NO EJECUTADA |
| 17 | Prueba de carga/concurrencia de dos clics simultáneos sobre «Pagar con Bold» | — | NO EJECUTADA (el caso está cubierto por `PAGO_YA_TIENE_ENLACE` y la reutilización, probados en SQL) |

## Riesgos y supuestos a confirmar en la primera ejecución real
1. Nombre exacto de los campos de `GET /online/link/v1/{id}` (se aceptan alternativas, pero si Bold no informa `is_sandbox` el cobro **no se activa**: queda en revisión «AMBIENTE_NO_VERIFICADO»).
2. Si Bold no informa el monto en la consulta del enlace, el cobro también queda en revisión (`MONTO_NO_COINCIDE`): es deliberado.
3. `payment_id` del webhook vs. `transaction_id` de la consulta: se usa el de la consulta como canónico.
4. Facturación electrónica: los cobros de Bold quedan `FISCAL_NO_CLASIFICADO` hasta que el contador decida.
5. Si la migración 235 de la rama contable ya contempla Bold, hay que coordinar el orden con la 228.
