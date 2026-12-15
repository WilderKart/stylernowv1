# Informe de la Fase 2 — pagos directos a barberías y retiro de Mercado Pago (2026-12-14)

## 1. Migraciones
| Migración | Contenido | Estado |
|---|---|---|
| 229 | `negocio_medio_pago` (medios cifrados), permiso `puede_verificar_pagos_directos`, rol/sede del verificador, vista `pago_directo_estado`, bloqueo de nuevos cobros/conexiones Mercado Pago, `pago.pasarela` por defecto `BOLD`, índice FK `pago_reserva.medio_id`, trigger anti-reasignación de negocio | Aplicada en producción (versión 20261214180000) |
| 230 | `estado_pago_directo_cliente`, avisos push al cliente a ~5 y ~1 min y al vencer, cron cada minuto | Aplicada en producción (versión 20261214180100) |

Reversión probada en copia de producción: `229_…_REVERSION.sql.txt`, `230_…_REVERSION.sql.txt`. Respaldo previo verificado: `C:\Users\karni\stylernow-respaldo-bd\pagos-directos-2026-12-14`. Se conservó todo el historial (tablas, migraciones, pagos y conexiones Mercado Pago).

Comprobaciones previas en producción: 0 pagos Mercado Pago pendientes, 0 conexiones, 8 pagos Bold aprobados intactos, superadmin intacto (1), 3 comprobantes REPORTADO sin tocar.

## 2. Retirado de Mercado Pago
Código: `lib/pagos/{mercadopago,conexiones,entorno,modo-mercadopago,oauth-mercadopago,webhook-mercadopago,reembolsos}.ts`, rutas OAuth `/api/pagos/mercadopago/*`, `/admin/mercadopago`, `panel/cobros` (ahora redirige a `/panel/pagos`), `modal-pago-mercadopago`, `pagos/modal-actions`, ruta de pago con pasarela en `/reserva/[id]/pago` (polling, tarjeta «Mercado Pago» y botón), reembolsos/conciliación del cron diario, CSP (SDK, iframes, imágenes y conexiones de Mercado Pago), variables en `.env.example`. Webhooks `/api/webhooks/mercadopago` y `/api/webhooks/pasarela/mercadopago` responden 410.
Base de datos: nuevos cobros y conexiones Mercado Pago rechazados con `MERCADOPAGO_RETIRADO`; el historial se conserva.
Suscripción: un único botón naranja «Pagar» que abre Bold; se retiró «Pagar con Bold».

**Pendiente del propietario:** borrar en Vercel (Production) `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET`, `MERCADOPAGO_WEBHOOK_SECRET`, `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY`. Conservar `PAGOS_CIFRADO_CLAVE`, `BOLD_*`, `VAPID_*`. Ya no las lee ningún código.

## 3. Pagos directos
Panel «Medios de pago» (solo propietario): Nequi, Daviplata, llave Bre-B, cuenta bancaria, QR y enlace; cifrados AES-256-GCM, enmascarados en pantallas administrativas; el cliente ve completo solo el medio de su reserva. Plazos: 10 min para pagar y 60 min (15 min–24 h configurable) para verificar. Comprobante imagen o PDF ≤ 2 MB, referencia de transacción, verificación manual con permiso `puede_verificar_pagos_directos` (apagado por defecto; solo el propietario lo concede; ADMIN/ADMIN_BARBER en todas las sedes, Guardian solo su sede; barbero y cliente nunca). La caja descuenta solo anticipos VERIFICADOS. Los 2 negocios con medios del modelo anterior se importan cifrados una sola vez al abrir su panel de pagos o una pantalla de pago (`importarMediosHeredados`).

## 4. Temporizador inteligente
Reloj flip MM:SS, barra de progreso, estados normal/advertencia/alerta/vencido, autoridad del servidor (`expira_at − hora del servidor`), resincronización al volver a la pestaña/red/foco con límite de consultas, push opcional (botón explícito) a ~5 y ~1 min, mensaje de comprobante recibido con la ventana de verificación, caso «ya transferí pero venció» (contactar a la barbería, no transferir de nuevo), reducción de movimiento y accesibilidad.
**Límites reales de la plataforma:** el navegador no puede mostrar una cuenta regresiva en la barra de estado del sistema; los avisos push dependen del permiso del usuario, del sistema (iOS solo con la PWA instalada) y de la latencia del despacho; una pestaña en segundo plano se acelera o congela, por eso se recalcula contra el servidor al volver. Ninguna lógica depende de JavaScript en segundo plano.

## 5. Pruebas
- Vitest: 563 pasan, 6 omitidas (65 archivos). Retirados los archivos exclusivos de Mercado Pago (checkout modal, webhook, sandbox, huérfanos, adicionales-pagos).
- SQL local: `pagos_directos_229` (36), `pago_directo_temporizador_230` (13), `rls_cross_tenant`, `rendimiento_131` en verde. Las pruebas SQL antiguas que simulaban conexiones Mercado Pago quedan marcadas para reescritura (`session_replication_role` ya aplicado donde bastó); varias fallan también por causas ajenas (índice único de superadmin local, datos locales).
- `tsc` limpio, `eslint` sin errores, `next build` correcto.

## 6. Despliegue
Migraciones 229 y 230 en producción; código en `main` (f86848b) desplegándose en Vercel. Bold y adicionales: Bold intacto; adicionales preparados, no activados.

## 7. Pendiente
Pruebas manuales en dispositivos reales (Android PWA, iOS PWA), reescritura de las suites SQL heredadas con Mercado Pago, borrado de variables en Vercel, nuevo respaldo antes de cualquier limpieza adicional.
