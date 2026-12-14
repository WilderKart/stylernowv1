# Bold API Link — resultados de pruebas

Fecha: 2026-12-14 · Rama `feat/pagos-bold`. **Nada de esto se ha ejecutado contra Bold real ni contra producción.** Estados: APROBADA / FALLIDA / BLOQUEADA (falta algo externo) / NO EJECUTADA.

## Entorno de las pruebas
- Base: copia desechable (`bold_scratch`) del Postgres local `supabase_db_sn-fase0` + migraciones 224–228 y 230–239. Descartable. Producción (consultada en solo lectura el 2026-12-14) ya tiene 001–227 aplicadas; la única migración de Bold pendiente allí es la 228.
- Bold: **simulado** (fetch falso). No hay llaves de Bold en este equipo.

## Matriz

| # | Prueba | Cómo | Estado |
|---|---|---|---|
| 1 | Migración 228 aplica sin errores y su reversión funciona (y se puede reaplicar) | psql | APROBADA |
| 2 | 45 verificaciones SQL: bandera, autorización, precio del servidor, reutilización, enlace/ambiente, inmutabilidad, aprobación, idempotencia, doble cobro, rechazo tardío, libro informativo en pruebas, permisos `anon`/`authenticated`, RLS, simulado vs. negocio real, otro proveedor en proceso, huérfanos, consola y filtros, regresión MP | `tests/sql/pagos_bold_228.sql` | APROBADA (45/45, base limpia con la secuencia completa) |
| 3 | Firma `x-bold-signature` (HMAC-SHA256 sobre Base64, llave vacía / secreta, alterada, ausente, mayúsculas) | `tests/pagos-bold.test.ts` | APROBADA |
| 4 | Cliente API: URL base constante, `x-api-key`, `amount_type CLOSE` COP, sin `expiration_date`, validaciones, sin llave, estados, `is_sandbox` nulo | idem | APROBADA |
| 5 | Confirmación: PAID válido, monto/moneda/ambiente/enlace distintos → revisión, estados ACTIVE/PROCESSING/REJECTED/CANCELLED/EXPIRED | idem | APROBADA |
| 6 | Webhook: llave según el registro, firma falsa, llave vacía en cobro real, cobro desconocido, 503 sin secreto, idempotencia, 200 inmediato, VOID, fallo transitorio, 400/413/500 | idem | APROBADA |
| 7 | Seguridad: sin `NEXT_PUBLIC_BOLD`, sin `BOLD_ENVIRONMENT`/`BOLD_API_BASE_URL`, llaves solo en servidor, sin logs de secretos | idem + `check:bundle` | APROBADA |
| 8 | Regresión Mercado Pago: archivos intactos, `crearPreferenciaDePago` rechaza BOLD, `aplicar_evento_pago` sigue guardando `MERCADOPAGO` | unitaria + SQL | APROBADA |
| 9 | Suite completa `vitest` (67 archivos, 594 pruebas; 4 archivos omitidos por requerir Docker/`WEBHOOK_INT`) | `npx vitest run` | APROBADA |
| 10 | `tsc` (sin errores nuevos; los `PageProps/LayoutProps` preexistentes requieren `next typegen`), `eslint` (0 errores), `check:auth`, `next build`, `check:bundle` | CLI | APROBADA |
| 11 | `check:paridad` de migraciones | CLI | NO CONCLUYENTE aquí (compara contra la base local de este worktree); se comparó a mano contra `list_migrations` de producción: 001–227 presentes, 228 es la única pendiente de Bold |
| 12 | Llamada real a `GET /payment_methods`, `POST /online/link/v1`, `GET /online/link/v1/{id}` con llaves de pruebas | — | BLOQUEADA (faltan llaves de pruebas en este equipo) |
| 13 | Campos reales de la respuesta (`is_sandbox`, `total`, `transaction_id`, `payment_method`, `currency`) | — | BLOQUEADA (se leen de forma defensiva; confirmar en la primera ejecución real) |
| 14 | Pago manual en el checkout de Bold con tarjeta y PSE de prueba | — | BLOQUEADA |
| 15 | «Probar el webhook» de Bold contra `https://app.stylernow.com/api/webhooks/bold` | — | BLOQUEADA (requiere desplegar y aplicar 228 en producción: pendiente de autorización) |
| 16 | E2E de navegador (`tests/e2e/pagos-bold.spec.ts`, build de producción, Bold simulado, 1440 px): pago aprobado (modal se actualiza solo, una renovación, un solo `pago_intento`, libro informativo), rechazado + reintento con cobro nuevo, firma de pruebas válida solo activa si Bold confirma (firma falsa/ausente 401, repetido = duplicado), consola de administración | Playwright | APROBADA (5/5) |
| 17 | Dos clics simultáneos en «Pagar con Bold» (navegador) y 4–6 sesiones SQL simultáneas | E2E + `tests/sql/pagos_bold_concurrencia.sh` | APROBADA: un solo cobro pendiente, un solo enlace |
| 18 | Cobros duplicados / aprobaciones simultáneas del mismo id: una sola renovación, un solo intento; ids distintos no renuevan de nuevo (quedan en revisión humana); rechazo tardío no degrada un aprobado | concurrencia SQL | APROBADA (6/6; requiere base desechable limpia) |
| 19 | Sondeo del modal: 4 s, 4 s, 4 s, 6 s, 8 s, 10 s, 15 s, 20 s, 30 s; pestaña oculta cada 30 s; tope 20 min; el servidor limita a 1 consulta a Bold cada 3 s por cobro | E2E (3–6 consultas en 30 s, no 7+) | APROBADA |
| 20 | Comercio: el `merchant_id` esperado por ambiente sale de la primera transacción aprobada; uno distinto → revisión `COMERCIO_NO_COINCIDE` | SQL (B5) + unitarias | APROBADA |
| 21 | Secuencia 224–227, 228, 230–239 sobre copia + compatibilidad con 235 (K1–K4: prueba no entra a contabilidad, real entra una vez, repetir no duplica, canal BOLD = `pasarela`) | `tests/sql/pagos_bold_contabilidad_228_235.sql` | APROBADA |

## Riesgos y supuestos a confirmar en la primera ejecución real
1. Nombre exacto de los campos de `GET /online/link/v1/{id}` (se aceptan alternativas, pero si Bold no informa `is_sandbox` el cobro **no se activa**: queda en revisión «AMBIENTE_NO_VERIFICADO»).
2. Si Bold no informa el monto en la consulta del enlace, el cobro también queda en revisión (`MONTO_NO_COINCIDE`): es deliberado.
3. `payment_id` del webhook vs. `transaction_id` de la consulta: se usa el de la consulta como canónico.
4. Facturación electrónica: los cobros de Bold quedan `FISCAL_NO_CLASIFICADO` hasta que el contador decida.
5. La 235 (rama contable) ya usa `pasarela='BOLD'` y `entorno='PRODUCCION'`: compatible, pero 228 debe aplicarse antes que 235.
6. Los E2E usan Bold simulado; el comportamiento real de Bold (campos exactos, latencia, webhooks en pruebas) solo se confirma en la primera prueba real.
7. Si el E2E se ejecuta en una pila local sin Realtime se usa `E2E_SIN_REALTIME=1` (solo filtra el error del websocket).
