# Retiro de Mercado Pago — 2026-12-18

Decisión del propietario: Wompi (llaves propias de cada barbería, comisión 0 %) es el **único** medio de pago en línea del cliente a la barbería; el pago directo con comprobante no cambia; lo que las barberías pagan a TAWILSTACK sigue siendo solo Bold.

## Qué se eliminó
- **Código:** `lib/pagos/{mercadopago,oauth-mercadopago,webhook-mercadopago,modo-mercadopago,conexiones,cobro,sincronizar,entorno}`, rutas `/api/webhooks/{mercadopago,pasarela}`, `/api/pagos/mercadopago/*`, `/admin/mercadopago`, modal de pago y `panel/cobros/{actions,vista-cobros}`; CSP del proxy (SDK, iframes, imágenes); variables `MERCADOPAGO_*`; textos en pantalla, i18n y README.
- **Base (migración 250, se aplica DESPUÉS de desplegar el código):** tablas `conexion_pago_negocio`, `conexion_pago_evento`, `oauth_estado`; columna `pago.conexion_pago_id`; funciones `oauth_*`, `conexion_*`, `negocio_cobra_con_mercadopago`. Un trigger bloquea cualquier cobro nuevo con pasarela MERCADOPAGO.
- **Conservado a propósito:** los `pago` históricos con pasarela `MERCADOPAGO` y su mapeo en el libro (`_libro_proveedor`), para contabilidad y auditoría. Los documentos de auditoría/evidencia anteriores no se reescriben.

## Qué cambia en la operación
- **Reembolsos de cobros Wompi:** manuales. `cancelar_reserva` sigue creando la fila en `reembolso`; el cron diario la pasa a `REQUIERE_REVISION` (RPC `reembolso_marcar_manual`, solo servicio) para que la barbería devuelva el dinero desde su panel de Wompi y se confirme.
- **Conciliación:** `reconciliarCobrosWompi` en el cron diario (tarea `conciliacion_wompi`) consulta por referencia los intentos pendientes.
- **Adicionales barbería → TAWILSTACK** (barberos extra, sedes, Mi Marca, WhatsApp, Ads): siguen apagados; si se activan sin Bold responden «Este pago con Bold todavía no está habilitado».
- Pruebas SQL: `tests/sql/correr_250.sh`. Los scripts SQL de migraciones anteriores (119–245) que insertan fixtures de Mercado Pago son históricos y solo valen antes de aplicar 250.

## Textos legales
Integrados y publicados por la migración 251 (TERMINOS 6, POLITICA_DATOS 4); detalle en `docs/legal/BORRADOR_RETIRO_MERCADO_PAGO_2026_12_18.md`. SQL listo para pegar: `docs/planes/PEGAR_EN_SUPABASE_250_251.sql`.

## Limpieza total (migración 252)
Por decisión del propietario se borra el último pago de Mercado Pago (SANDBOX, rechazado) y sus movimientos de libro, Colombia pasa a BOLD (los demás países no se tocan: por ahora solo se opera Colombia, el resto queda fuera hasta investigar su regulación; la fila de México conserva su valor y por eso la restricción de `pais` lo sigue aceptando), se retiran las funciones obsoletas y el trigger pasa a llamarse `trg_validar_pasarela_pago`. Se conservan, por ser prueba de auditoría/aceptación legal: `evento_auditoria`, `evidencia_legal` y las versiones anteriores de `texto_legal`. Prueba: `tests/sql/correr_252.sh`.
