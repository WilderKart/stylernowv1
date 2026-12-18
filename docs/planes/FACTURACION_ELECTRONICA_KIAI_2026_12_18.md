# Facturación electrónica por barbería con KIAI — arquitectura, auditoría y pendientes (2026-12-18)

Rama `feat/planes-pos-facturacion`. Todo es **local**: no hay despliegue, no se tocó producción, no se emitió ningún documento real, no hay credenciales de KIAI ni cobros reales de Bold.

## 1. Auditoría inicial (antes de construir)
- Existía una facturación de la **plataforma hacia las barberías** (migraciones 219–221, `src/lib/facturacion/`, proveedores MATIAS/YABI). No sirve para este caso: factura a nombre de TAWILSTACK, no de cada barbería. Se dejó intacta.
- El POS no guardaba identificación fiscal del cliente (el CRM no la tiene) ni decisión de comprobante.
- `facturacion_dian` estaba en `plan_caracteristica`; la migración 241 la apaga en los 4 planes (el POS no emite documento electrónico).
- Cifras: Essential = 1 barbero y adicional = 51.900. Autorizadas por el propietario el 2026-12-18 → Essential = 2 y adicional = 14.900 en los 4 planes (migración 242). Gift cards se quedan en los 4 planes.
- Migraciones 237–239 (motor contable) **no están en esta rama**; se numeró 240–243 sin reutilizar números. 240–243 no tocan tablas contables.

## 2. Arquitectura
- **Una sola integración de TAWILSTACK con KIAI, un emisor por barbería.** El NIT, la razón social, el suscriptor y la sede de KIAI son de cada negocio (`fe_perfil_tributario`). Nunca se envía el NIT de TAWILSTACK como emisor. Los secretos solo existen en variables de entorno del servidor (`KIAI_*`).
- **Base de datos (migración 243):** todas las reglas viven en funciones `SECURITY DEFINER`; las tablas son de solo lectura para el navegador (RLS por `negocio_id` / sede). Documentos aceptados y comprobantes internos son inmutables por trigger. Una sola factura o comprobante interno por venta (índice único). Consecutivo fiscal asignado una sola vez al confirmar.
- **Backend (TypeScript):** `src/lib/fe/kiai/` (config, cliente HTTP con timeouts, mapeo) y `src/lib/fe/procesador.ts` (cola → KIAI → resultado). Ruta `POST /api/fe/procesar` (solo `CRON_SECRET`), **sin programar** en `vercel.json`.
- **Estados:** BORRADOR → EN_COLA → ENVIANDO → EN_VALIDACION → ACEPTADA | RECHAZADA | ERROR_TECNICO. La respuesta inicial de KIAI **no** es aceptación: solo se acepta con CUFE y un estado configurado como aceptado.
- **Comprobante interno:** numeración propia, leyenda obligatoria no editable (pantalla, PDF y pie), sin CUFE/QR/numeración fiscal, no cuenta como consumo de KIAI, no se convierte en factura en silencio. Bloqueado en el servidor si el negocio está obligado, siempre emite o la obligación es indeterminada.
- **Devoluciones:** `registrar_devolucion_pos` ajusta la comisión de forma proporcional (ajuste negativo pendiente de liquidar; la comisión original se conserva) y **prepara** una nota crédito solo si existe una factura aceptada. No se emite hasta que KIAI confirme el procedimiento. Un comprobante interno no genera nota crédito.
- **Adicional $109.900/mes:** estados no contratado / pendiente de pago / activo / pago vencido / suspendido / cancelado. Solicitar **no** activa; solo una función exclusiva del servicio con pago confirmado ≥ precio activa, una vez por referencia.
- **SuperAdmin:** `/admin/kiai` (consumo mensual, tarifa por tramo, costo estimado vs conciliado, ingreso, margen, alertas configurables, sin suspensión automática).
- **Dueño:** `/panel/facturacion` (adicional, datos fiscales, obligación con fuente, historial con búsqueda, descarga) y modal en la caja.

## 3. Archivos
Migraciones: `242_*`, `243_*` (+ reversiones `.sql.txt`). SQL de pruebas: `tests/sql/facturacion_barberias_243.sql`, `tests/sql/correr_243.sh`, `tests/sql/limites_plan_156.sql` (ajustado a Essential = 2).
Código: `src/lib/fe/**`, `src/app/api/fe/**`, `src/app/panel/facturacion/**`, `src/app/panel/pos/comprobante-modal.tsx` (+ enlace en `lista-pos.tsx`), `src/app/admin/kiai/**`, navegación y buscador. Pruebas: `tests/unit/fe-kiai.test.ts`.

## 4. Pruebas ejecutadas (base local, transacción con ROLLBACK)
- `pos_planes_240.sql`: 8 bloques OK. `facturacion_barberias_243.sql`: 9 bloques OK (adicional, perfil/habilitación, obligación e interno, factura/idempotencia, resultados KIAI, rechazo y reintento, devoluciones/nota crédito/comisión, consumo, aislamiento). `limites_plan_156.sql`: OK con Essential = 2. Reversión de 243 verificada.
- Vitest `tests/unit/fe-kiai.test.ts`: 10 pruebas OK con servidor simulado (nunca KIAI real).
- `eslint` sobre los archivos nuevos: sin errores. `tsc`: sin errores en archivos nuevos (el resto del repo falla en este worktree por tipos generados ausentes, preexistente).
- **No** se ejecutó: prueba de interfaz en navegador, prueba E2E, prueba de carga ni nada contra KIAI real.

## 5. Preguntas abiertas para KIAI
1. URL base oficial y diferencia exacta producción / habilitación.
2. Estructura interna completa de `FacturaVenta` y códigos DIAN de medios de pago (el mapeo usa nombres provisionales).
3. Representación de la propina (hoy no se envía como ingreso).
4. Vocabulario de `Validaciones.Estado` (por eso las listas `KIAI_ESTADOS_ACEPTADOS/RECHAZADOS`).
5. Procedimiento y endpoint para emitir **nota crédito**.
6. ¿Existen webhooks de cambio de estado? (hoy: consulta periódica).
7. Alta de suscriptor/sede/resolución por API para cada barbería (`CrearSuscriptor`, `HabilitarFacturador`, `Sedes/AsignarResolucion`): flujo y datos exactos.
8. Semántica de `ClaveIdempotencia` ante reintentos.
9. ¿El tramo alcanzado aplica a todos los documentos del mes? ¿Los rechazados por la DIAN se cobran?
10. Formato de error y límites de tasa.

## 6. Clasificación honesta
**Implementado y probado (local):** adicional con estados; perfil tributario y bloqueo de producción; decisión por venta y comprobante interno; borrador/confirmación idempotente; idempotencia y no retroceso de estados; aislamiento por barbería; devoluciones con comisión proporcional; consumo y tarifa por tramos; reversión; cliente KIAI con servidor simulado.
**Parcial:** modal y pantallas (compilan y pasan lint, no probadas en navegador); correo de la factura aceptada y descarga de XML/PDF (el PDF se descarga si KIAI devolvió la representación; **falta el envío por correo**); búsqueda en historial por número/CUFE/cliente (sin filtro por fecha); pantalla de devoluciones desde el historial de ventas (la acción existe, falta la pantalla); alertas del SuperAdmin se calculan, no se notifican.
**Preparado, pendiente de credenciales:** envío real y consulta a KIAI (`KIAI_FE_ENABLED`, `KIAI_BASE_URL`, `KIAI_API_KEY`); alta de suscriptores por barbería; set de pruebas DIAN.
**Pendiente de confirmación de KIAI:** preguntas 1–10 (nota crédito, propina, medios de pago, estados, webhooks, tarifas).
**Pendiente de autorización comercial:** conexión del cobro de $109.900 con Bold (el adicional hoy solo se activa por la función de servicio; no se tocó el flujo Bold de planes); activar en producción (`fe_config.produccion_permitida` está en falso); programar el worker en `vercel.json`; aplicar 240–243 a producción.
**No implementado:** emisión real de nota crédito; webhooks; conciliación automática con KIAI; envío de alertas por correo; textos comerciales de la web pública y FAQ (copia sugerida: «Adicional Facturación electrónica: $109.900/mes, sujeto a habilitación y condiciones. El POS no emite documento electrónico; el comprobante interno no es factura. No incluye documentos ilimitados.»).
