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

## Resultados finales de las pruebas manuales en sandbox (2026-12-14)
Todas con el negocio MAFIA desde `https://app.stylernow.com`, enlaces con `is_sandbox = true`, ningún cobro real. Los datos de tarjeta y de PSE los escribió el propietario en el checkout de Bold; la verificación en base la hizo Claude consultando a Bold (el estado nunca lo decide el navegador). Tras cada pago aprobado, MAFIA se devolvió a `REQUIERE_PLAN` para repetir.

| Prueba | Resultado en Bold | StylerNow | Clasificación |
|---|---|---|---|
| VISA `4111111111111111` | Aprobada (tx `SJVNOGNBK4W`, PRESTIGE $195.930) | Un pago `APROBADO`, un intento, suscripción activada una vez, libro INFORMATIVO | **APROBADA** |
| MasterCard `5100010000000015` | Aprobada (tx `SZ8NCVI77MY`, PRESTIGE $195.930) | Igual que la anterior; ID de transacción coincide en `pago_bold`, `pago` y `pago_intento` | **APROBADA** |
| PSE «Banco que aprueba» | Aprobada (tx `S2YG2DC64VV`, STUDIO $97.930) | Igual; ID coincide en las tres tablas | **APROBADA** |
| PSE «Banco que rechaza» | Rechazada («Tu transacción fue rechazada») | Pago sigue `PENDIENTE` (el enlace de Bold sigue `ACTIVE` y permite reintentar); no se activó nada | **APROBADA** (rechazo correcto) |
| PSE «Banco que simula un error» | Rechazada («Algo salió mal») | No se activó nada. Al reintentar, el enlace quedó `PROCESSING` en Bold y el pago `PENDIENTE`; se cerró a mano (`RECHAZADO`/`CANCELLED`) por ser dato de pruebas | **APROBADA** (con el caso «en proceso» mejorado, ver abajo) |
| Tarjeta «rechazada» `4970110000000062` | **Aprobada** por el checkout (tx `S1ZGHOBE61P`) | Reflejó lo que Bold confirmó | **NO CONCLUYENTE por Bold** |
| Tarjeta «fallida» `5204730000008404` | **Aprobada** por el checkout (al menos `SBV2R5XVLTJ`; repetida más de una vez con el mismo resultado) | Reflejó lo que Bold confirmó | **NO CONCLUYENTE por Bold** |
| Tarjeta inventada, CVC y fecha incorrectos | **Aprobada** por el checkout (tx `S08V5SCAJDQ`, $48.930) | Reflejó lo que Bold confirmó | **NO CONCLUYENTE por Bold** |
| «Probar el webhook» desde el panel de Bold | El panel guardó URL y llave pero no mostró resultado; no llegó ninguna solicitud a StylerNow (0 filas de origen Bold, 0 registros en Vercel) | El endpoint responde 200 a eventos firmados con la llave de pruebas (verificado con 5 eventos enviados a mano, procesados con re-consulta a Bold; idempotente) | **BLOQUEADA** (límite del panel de Bold en pruebas) |
| Consola `/admin/pagos-plataforma` | No revisada con navegador (el acceso exige verificación Turnstile, que no se evade) | Verificado por consulta directa a la base: pagos, intentos, ambiente y libro | **NO EJECUTADA** en pantalla |

### Hallazgos
- **El checkout de Link de pagos en sandbox aprueba cualquier tarjeta de crédito** (rechazada, fallida e inventada), contra lo que describe la documentación del botón de pagos. PSE sí distingue aprobado/rechazado/error. No es un defecto de StylerNow, que confirma cada cobro contra la API de Bold antes de activar nada. Debe confirmarse con soporte de Bold; con las llaves de producción los rechazos reales dependen del banco emisor.
- **Pago PSE «en proceso»:** Bold bloquea el enlace mientras espera al banco («Tienes una transacción en proceso»). Antes StylerNow reabría Bold sin explicación. Corregido (`95b8d75`, `25b5f72`, en producción): aviso «Tu pago está en proceso… no pagues de nuevo», botón «Verificar ahora» que ahora muestra la hora de la consulta y el resultado. Pruebas unitarias: 56. Sin migración.
- **ID de transacción en `pago_bold`:** conserva el del primer intento (inmutable por diseño: trigger `trg_pago_bold_inmutable`). El ID financiero correcto está en `pago.id_transaccion_pasarela` y `pago_intento`, que es el que se usa para conciliar. Se descartó una migración; no se modificó el trigger.
- **`merchant_id`:** el enlace no lo devuelve; la comprobación de comercio no puede aplicarse en sandbox.
- No se cambió a credenciales reales, no se cobró dinero real y Mercado Pago no se tocó.
