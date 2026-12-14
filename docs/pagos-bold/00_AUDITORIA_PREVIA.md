# Bold API Link de Pagos — auditoría previa a la implementación

Fecha: 2026-12-14 · Rama `feat/pagos-bold` (desde `origin/main` 46d4b83) · Alcance: planes y suscripciones de StylerNow (cobro de la plataforma a las barberías).

## 1. Qué había (todo verificado en el código real)

| Pieza | Estado | Dónde |
|---|---|---|
| Cobro de planes | Solo Mercado Pago (Checkout Pro, cuenta de la plataforma). `solicitar_pago_plan` (migración 133) crea el `pago`; el servidor crea la preferencia | `src/app/panel/suscripcion/actions.ts`, `src/lib/pagos/cobro.ts` |
| Tabla `pago` | Tiene `pasarela`, `entorno` (SANDBOX/PRODUCCION, inmutable desde la 129), `id_preferencia_pasarela`, `metadata` (concepto, plan, ciclo) | migraciones 008, 129 |
| Efecto del pago | `aplicar_evento_pago` (envoltura de la 219 sobre `_aplicar_evento_pago_base`): idempotente, doble cobro, pago tardío, revisión manual (`pago_revision`) | 219 |
| Intentos | `pago_intento (proveedor, id_transaccion)` | 219 |
| Webhooks | `webhook_evento` + `webhook_registrar` / `webhook_registrar_resultado` (idempotencia en base) | 119, 130 |
| Ruta pública | El proxy deja pasar `/api/webhooks/*` y `/api/cron/*` sin sesión | `src/proxy.ts` |
| Libro financiero | `libro_movimiento` se llena por trigger desde `pago`; **no distingue ambiente** | 122 |
| Facturación electrónica | `_fiscal_concepto` solo clasifica `MERCADOPAGO/MERCADO_PAGO/TRANSFERENCIA`; cualquier otra pasarela queda `FISCAL_NO_CLASIFICADO` | 221 |
| Conciliación | Cron diario `/api/cron/diario` (Vercel); el modal consulta cada 4 s | `src/app/api/cron/diario/route.ts` |
| Bold | **No existía nada** (ni código, ni tablas, ni variables) | — |

## 2. Hallazgos que condicionan el diseño

1. **El webhook de Bold no trae `is_sandbox`** y su `metadata.reference` es el id del enlace (`LNK_…`), no nuestra referencia. Hay que guardar el ambiente por cobro al crear el enlace (lo informa `GET /online/link/v1/{id}`) y buscar el cobro por `payment_link`.
2. **En pruebas Bold firma con llave vacía**: cualquiera puede fabricar esa firma. Por eso la firma sola no activa nada: el servidor reconsulta el enlace a Bold con la llave de identidad y valida enlace, monto, moneda y ambiente.
3. **Bold no envía webhooks automáticos en modo de pruebas** (solo el botón «Probar el webhook»): hacen falta sondeo del modal y conciliación.
4. El libro financiero cuenta como ingreso cualquier cobro aprobado, también los de sandbox → hay que marcar los de prueba de Bold como informativos.
5. La facturación electrónica no clasifica Bold: queda en `FISCAL_NO_CLASIFICADO` (comportamiento seguro, pendiente de decisión del contador).
6. La unidad de `expiration_date` (ms o ns) es ambigua en la documentación: se omite; la vigencia la controla StylerNow.
7. El cron de Vercel es diario: la actualización en vivo depende del webhook y del sondeo.

## 3. Decisiones de diseño

- **Aditivo**: Mercado Pago no se modifica funcionalmente. Cambios mínimos en archivos compartidos: `sincronizar.ts` (despacha los cobros BOLD a su propio confirmador), `cobro.ts` (rechaza un cobro BOLD) y `actions.ts` (la reanudación de MP ignora cobros BOLD).
- **Migración 228** (aplicable por separado, con reversión): tabla `pago_bold`, bandera `pagos_bold`, `bold_*` (solicitar, registrar enlace, actualizar, aplicar evento, conciliar, cerrar huérfanos), `_pago_proveedor`, envoltura de `aplicar_evento_pago` que guarda el proveedor correcto en `pago_intento`, trigger del libro, `pagos_plataforma_admin_listar`.
- **Ambiente por transacción** (`pago_bold.is_sandbox` y `pago.entorno`), nunca por variable global. El paso a producción = reemplazar `BOLD_API_KEY` y `BOLD_SECRET_KEY`.
- **Llave de la firma según el registro guardado**: pruebas → llave vacía; producción → `BOLD_SECRET_KEY`. Una firma de producción no se acepta con llave vacía y viceversa.
- **Mismo checkout en pruebas y producción**: el ambiente solo se ve en `/admin/pagos-plataforma`.
- **Un cobro simulado nunca activa a un negocio que ya pagó de verdad** (queda en revisión).

## 4. Fuera de esta etapa (por instrucción)

No se aplica nada en producción, no se retira Mercado Pago (solo se documenta: `02_RETIRO_MERCADO_PAGO.md`), no se declara a Bold como certificado ni aprobado.
