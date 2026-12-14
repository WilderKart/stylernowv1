# Bold: configuración, pruebas manuales y paso a producción

## A. Despliegue (requiere autorización expresa; hoy NO está hecho)
1. Aplicar la migración `228_pagos_bold_api_link.sql` en producción **antes** del código (hay que aplicar antes 222–227 pendientes; producción está en 221). Reversión: `228_pagos_bold_api_link_REVERSION.sql.txt`.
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
