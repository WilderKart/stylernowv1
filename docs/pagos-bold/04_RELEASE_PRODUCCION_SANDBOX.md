# Release a producción con Bold en sandbox — 2026-12-14

Estado: **publicado y verificado a nivel de infraestructura; pruebas de pago con tarjeta/PSE PENDIENTES** (requieren sesión de dueño QA y entrada de tarjetas de prueba por el propietario). Bold opera solo con llaves de PRUEBAS; no hay cobros reales.

## Publicación
| Elemento | Resultado |
|---|---|
| Commit | `b601664` (incluye `1275379`), rama `feat/pagos-bold` publicada y `main` avanzado por fast-forward (46d4b83 → b601664) |
| Deployment Vercel Production | `dpl_A3jzpj3xM2yqvArA9ADF31o55yUj`, READY, alias `app.stylernow.com` |
| Revisión previa | árbol limpio; sin `.env`, llaves ni tokens en el diff; Mercado Pago sin cambios funcionales (solo guardas en `cobro.ts`, `sincronizar.ts`, `actions.ts`) |
| Variables Vercel | `BOLD_API_KEY` y `BOLD_SECRET_KEY` existen solo en Production (sensibles, valores no leídos); sin `NEXT_PUBLIC` de Bold, sin `BOLD_ENVIRONMENT`/`BOLD_API_BASE_URL`; variables de Mercado Pago intactas |

## Base de datos
| Paso | Resultado |
|---|---|
| Estado previo | 229 migraciones registradas, última `20261208200500` (001–227); 228 pendiente; sin 230–239 |
| Respaldo | `~/stylernow-respaldo-bd/bold-228/respaldo_pre228.tar.enc` (AES-256, clave en `~/stylernow-respaldo-bd/clave_bold-228.txt`), esquema `public` y `supabase_migrations` completos + datos de `auth.users`/`auth.identities`; SHA-256 en `SHA256SUMS.txt` (descifrado y hash verificados); restauración de prueba en base desechable: 205 tablas y datos coinciden (los errores residuales vienen del `auth` simulado de la base desechable). Fuera del repositorio |
| Restaurar | descifrar: `openssl enc -d -aes-256-cbc -pbkdf2 -pass file:<clave> -in respaldo_pre228.tar.enc \| tar x`; cargar `public_completo.sql` en una base nueva con `auth`/extensiones y revisar antes de copiar filas |
| Migración | `228_pagos_bold_api_link.sql` aplicada y registrada (`20261214160000`); 230–239 NO aplicadas |
| Verificación | `pago_bold` con RLS, 6 índices, 11 restricciones; 8 funciones `bold_*`; `anon` sin ejecución ni permisos; `authenticated` solo `SELECT` en la tabla y `EXECUTE` en `bold_habilitado`/`bold_solicitar_pago_plan`; 0 filas en `pago`/`pago_bold` antes de probar |
| Pruebas SQL (con ROLLBACK, sin residuos) | 45/45 aprobadas en producción; concurrencia y 228×235 aprobadas en copia (no se ejecutan en producción porque confirman datos) |

## Smoke tests en `https://app.stylernow.com`
`/`, `/login`, `/para-negocios` 200; `GET /api/webhooks/bold` 200; webhook sin firma 401; firma de pruebas con referencia desconocida 401; JSON inválido 400; webhook de Mercado Pago sin firma 401 (igual que antes); 0 errores de runtime en 30 min.

## Pruebas de pago
| Prueba | Estado |
|---|---|
| `is_sandbox = true` en un enlace real | NO EJECUTADA (requiere crear un enlace desde una barbería de prueba) |
| VISA `4111111111111111` aprobada | NO EJECUTADA |
| MasterCard `5100010000000015` aprobada | NO EJECUTADA |
| Tarjeta rechazada `4970110000000062` | NO EJECUTADA |
| Tarjeta fallida `5204730000008404` | NO EJECUTADA |
| PSE (aprueba / rechaza / error) | NO EJECUTADA |
| «Probar el webhook» desde el panel de Bold | NO EJECUTADA (acción manual del propietario en el panel de Bold) |

## Apagado de emergencia
`update feature_flag set activo=false where clave='pagos_bold';` (verificada la tabla: columnas `clave`, `activo`). Mercado Pago sigue funcionando; no se borra nada. La bandera quedó **activa** tras verificar el despliegue.

## Actualización 2026-12-14 (tarde): primeras pruebas reales en sandbox y corrección de avisos
- **`is_sandbox = true` verificado** con un enlace real (`LNK_TSJXSH0797`, MAFIA, Essential, $48.930): `pago_bold.is_sandbox = true`, entorno SANDBOX, checkout con «Modo de pruebas». APROBADA.
- **Tarjeta `4970110000000062`** (documentada «rechazada»): el checkout de Bold la aprobó (`PAID`, `CREDIT_CARD`, tx `S1ZGHOBE61P`). StylerNow actuó según la consulta autenticada a Bold: un solo pago aprobado, una sola renovación, un solo `pago_intento`, libro INFORMATIVO. El comportamiento de las tarjetas de simulación en el checkout de link de pagos se debe confirmar con Bold. El enlace no devolvió `merchant_id`, por lo que la comprobación de comercio no pudo aplicarse; no llegó webhook automático (esperado en pruebas); el estado lo detectó el sondeo.
- MAFIA se devolvió a `REQUIERE_PLAN` (con autorización) para repetir pruebas; el pago aprobado queda en el historial.
- **Corrección `06986d7`** (en producción, deployment `dpl_5nCqVUjsoffbghJfiCvkgGHGQB6P`): los pagos que no pueden iniciarse mostraban el mensaje en una línea fuera de la vista. Ahora hay un aviso centrado (X, Escape, cuenta regresiva de 12 s) para: faltan datos de facturación, pago abierto con otro medio, otros motivos. «Pagar y reactivar» apunta a `#elegir-plan`. Sin migración. En MAFIA el bloqueo real era un pago de Mercado Pago PENDIENTE que impedía iniciar Bold (el control de datos de facturación está apagado en producción); se cerró ese pago de prueba. Verificado en producción: el aviso aparece correctamente.
- Pendiente: tarjeta fallida `5204730000008404`, PSE (3 bancos), MasterCard y webhook desde el panel de Bold.
