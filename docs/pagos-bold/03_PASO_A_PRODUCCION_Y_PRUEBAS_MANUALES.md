# Bold: configuración, pruebas manuales y paso a producción

## A. Despliegue (requiere autorización expresa; hoy NO está hecho)
1. Aplicar la migración `228_pagos_bold_api_link.sql` en producción **antes** del código (producción ya tiene 001–227; ver la sección E). Reversión: `228_pagos_bold_api_link_REVERSION.sql.txt`.
2. En Vercel (Production) definir solo: `BOLD_API_KEY` (llave de identidad **de pruebas**) y `BOLD_SECRET_KEY` (llave secreta de pruebas; en pruebas Bold firma con llave vacía, el valor es irrelevante pero conviene dejarla definida para los cobros reales).
3. Desplegar. Sin `BOLD_API_KEY` el botón de Bold no aparece.
4. Apagado de emergencia sin desplegar: `update feature_flag set activo=false where clave='pagos_bold'` (los cobros nuevos con Bold se bloquean; los abiertos se siguen confirmando).

## B. Configurar el webhook en Bold
Panel de Bold → Integraciones → Webhooks → URL: `https://app.stylernow.com/api/webhooks/bold`. Eventos: `SALE_APPROVED`, `SALE_REJECTED`, `VOID_APPROVED`, `VOID_REJECTED`. La URL responde 200 al GET de verificación.

## C. Pruebas manuales en el ambiente de pruebas (con una barbería QA existente)
1. Entrar como dueño QA → Plan y facturación → elegir plan → **Pagar con Bold**. Se abre el checkout de Bold en otra pestaña y el modal queda «Completa el pago en Bold».
2. Pagar con tarjeta de prueba de Bold y repetir con PSE de prueba. El modal debe pasar a «¡Pago aprobado!» solo (sondeo de 4 s) y el plan quedar activo.
3. Pago rechazado (tarjeta de prueba rechazada): el modal muestra «El pago no se completó» y «Intentar de nuevo» crea un cobro nuevo.
4. En Bold, «Probar el webhook» con la URL anterior y la llave de identidad de pruebas: debe responder 200. Un webhook de prueba con referencia desconocida se registra como `COBRO_DESCONOCIDO` sin efecto (esperado).
5. Entrar como SuperSU → `/admin/pagos-plataforma`: el cobro aparece con proveedor Bold, ambiente **Prueba**, estado y enlace. Probar los filtros.
6. Verificar que el cobro de prueba no suma en el libro (movimientos informativos) y no genera factura.
7. Qué debe quedar registrado: `pago` (BOLD, SANDBOX), `pago_bold`, `pago_intento` (proveedor BOLD), `webhook_evento` (BOLD, firma `SIN_SECRETO_LOCAL`).

## D. Paso a producción real (solo con aprobación de Bold)
1. Aprobación escrita de Bold y cuenta de producción activa.
2. En Vercel: **reemplazar únicamente** `BOLD_API_KEY` y `BOLD_SECRET_KEY` por las de producción y redesplegar. No hay `BOLD_ENVIRONMENT` ni `BOLD_API_BASE_URL`: el ambiente de cada enlace lo informa Bold (`is_sandbox`) y se guarda por cobro.
3. Reconfigurar el webhook en la cuenta de producción de Bold (misma URL).
4. Hacer un cobro real mínimo con una barbería propia y verificar: webhook firmado con `BOLD_SECRET_KEY` (firma `VALIDA`), ambiente Producción en la consola, plan activo, libro con ingreso real.
5. Los cobros de prueba anteriores quedan marcados «Prueba» para siempre; un pago simulado nunca activa a un negocio que ya pagó de verdad (queda en revisión).

## E. Secuencia única de migraciones y respaldo (nada de esto se ha ejecutado en producción)

**Estado de producción (consulta de solo lectura, 2026-12-14):** 001–227 aplicadas (222–227 en el orden 224, 225, 226, 223, 227). La 193 no está registrada: no usar `db push` a ciegas.

**Secuencia (probada completa sobre copia: 224–227 → 228 → 230–239, sin errores, 45/45 + K1–K4):**
1. Respaldo (sección siguiente).
2. Aplicar `228_pagos_bold_api_link.sql` **como un solo archivo**, en una sola transacción (SQL Editor o MCP `apply_migration`), con la bandera `pagos_bold` creada apagada o encendida según se decida.
3. Verificar: `select count(*) from pg_proc where proname like 'bold_%'` = 8 y `select clave, activo from feature_flag where clave='pagos_bold'`.
4. Desplegar el código.
5. Más adelante, y solo con la aprobación de la rama contable: 230–239 en orden numérico (235 exige que 228 ya esté).
Reversión de la 228: `228_pagos_bold_api_link_REVERSION.sql.txt` (archiva `pago_bold` si tiene filas y restaura el contenedor original de `aplicar_evento_pago`).

**Respaldo y recuperación antes de aplicar la 228** (producción no tiene copias automáticas con punto en el tiempo: este respaldo es manual y obligatorio):
- Esquema y datos de lo que la 228 toca, desde un equipo con `pg_dump` y la cadena de conexión de producción en una variable de entorno (nunca en Git):
  `pg_dump "$PROD_URL" --schema-only -t public.pago -t public.pago_intento -t public.pago_revision -t public.feature_flag -f respaldo_228_esquema.sql`
  `pg_dump "$PROD_URL" --data-only -t public.pago -t public.pago_intento -t public.pago_revision -t public.feature_flag -f respaldo_228_datos.sql`
- Definiciones de las funciones que se reemplazan: `select pg_get_functiondef('public.aplicar_evento_pago(...)'::regprocedure)` (y de `_aplicar_evento_pago_base`), guardadas en un archivo.
- Guardar los archivos fuera del repositorio (carpeta privada del propietario).
- Recuperación: (a) si la 228 falla, la transacción se revierte sola; (b) si falla después, ejecutar la reversión; (c) si hubiera daño en datos, restaurar solo las filas de `pago`/`pago_intento`/`feature_flag` desde `respaldo_228_datos.sql` a una tabla temporal y comparar antes de copiar. La 228 no modifica filas existentes de `pago`: solo añade objetos.

## F. Primeras pruebas reales contra el sandbox de Bold (después de aplicar 228 y desplegar, con autorización)
Las llaves de pruebas ya están en Vercel Production (no se comparten ni se guardan en Git). Las variables de Production no existen en los despliegues Preview, por eso esta prueba solo es posible tras desplegar a Production.
1. Comprobar que el despliegue de Production es el esperado y que la bandera `pagos_bold` está activa.
2. Webhook en Bold (panel → Integraciones): `https://app.stylernow.com/api/webhooks/bold`; probar el webhook: debe responder 200 (referencia desconocida = `COBRO_DESCONOCIDO`, sin efecto).
3. Con una barbería QA propia (no una de clientes reales): Plan y facturación → **Pagar con Bold**. Anotar la hora.
4. En la consola `/admin/pagos-plataforma`: el cobro debe verse Bold, ambiente **Prueba**, estado Pendiente y el enlace `LNK_…`. Si dice Producción o no informa ambiente, detenerse y no pagar.
5. Pagar con tarjeta de prueba de Bold: el modal debe pasar a «¡Pago aprobado!» (Bold no envía webhook automático en pruebas: lo detectan el sondeo del modal y la conciliación diaria). Repetir con PSE de prueba y con una tarjeta rechazada.
6. Verificar: plan renovado una sola vez; `pago_intento` con proveedor BOLD; libro informativo (sin ingreso real); sin factura emitida.
7. Registrar en `01_RESULTADOS_PRUEBAS.md` los campos reales de Bold (`is_sandbox`, `total`, `transaction_id`, `payment_method`, `merchant_id`) y cualquier diferencia con lo supuesto.
8. Apagado inmediato si algo falla: `update feature_flag set activo=false where clave='pagos_bold'`.
Pagos reales: no se hacen hasta tener la aprobación escrita de Bold (sección D).
