# Facturación electrónica por barbería con KIAI — arquitectura, auditoría y pendientes (2026-12-18)

> **Nota 2026-12-18:** Mercado Pago fue retirado de StylerNow (migración 250). El cobro cliente → barbería es solo Wompi (llaves de cada barbería) o pago directo; barbería → TAWILSTACK es solo Bold. Las referencias a Mercado Pago en este documento son históricas.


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

## 4. Pruebas ejecutadas
- SQL en base local (una transacción con ROLLBACK): `pos_planes_240`, `facturacion_barberias_243` (9 bloques), `mercadopago_barberias_244`, `adicional_fe_bold_245`, `facturacion_246` (246-1 a 246-4: preparación automática, correos, alertas, búsqueda con aislamiento), `limites_plan_156`. Reversiones verificadas.
- Vitest: 74 archivos, 635 pruebas OK (incluye `fe-kiai` con servidor simulado, `fe-correos`, `devolucion-monto`, `pagos-bold`, `fuera-de-alcance`). Nunca se llamó a KIAI real.
- Compilación de producción (`next build --webpack`) OK. Detectó un defecto real (acciones de servidor no `async` en `facturacion/actions.ts`), corregido. Con Turbopack el *junction* de `node_modules` del worktree impide compilar: es del entorno, no del código.
- Navegador (build de producción local contra base local, Turnstile con claves de prueba de Cloudflare): inicio de sesión del dueño; `/panel/facturacion` con adicional activo, datos fiscales, tarjeta «Por revisar», filtros, listado por estado, detalle (cliente, CUFE, valores, medio de pago), reenvío (crea un `fe_correo` REENVIO sin crear otra factura), XML sin payload responde «aún no disponible», exportación CSV; `/panel/pos/ventas` con estado de factura por venta y devolución deshabilitada si no hay cobro.
- **No** probado: pago real con Bold ni OAuth/sandbox de Mercado Pago (requieren credenciales), `/admin/kiai` en navegador (compila y pasa lint; falta sesión SuperAdmin local), diálogo de devolución con una venta que tenga cobros, envío real de correo (Resend), nada contra KIAI real.

## 4b. Separación de dineros: Bold y Mercado Pago
- **Bold** cobra lo que las barberías le pagan a TAWILSTACK: suscripciones, adicional de facturación ($109.900), paquetes. `pago.cuenta_cobro = PLATAFORMA`.
- **Mercado Pago** cobra lo que el cliente final le paga a la barbería (anticipo, saldo, propina, gift card, membresía) con la cuenta de Mercado Pago de **cada barbería** (OAuth por negocio). StylerNow no tiene token propio ni centraliza dinero; comisión 0. `pago.cuenta_cobro = NEGOCIO`. Coexiste con el pago directo (llaves, Nequi, cuenta): el cliente ve «Paga en línea» junto al pago directo.
- Garantías en base de datos (migración 244): un trigger impide un pago por Mercado Pago de un concepto de TAWILSTACK (`MERCADOPAGO_SOLO_COBROS_DE_BARBERIA`); `pagos_resumen_por_cuenta` separa ingresos de StylerNow del dinero de las barberías.
- Adicional con Bold (migración 245): `bold_solicitar_pago_fe_adicional` (solo dueño, solo CO, precio desde `addon_precio`, renovación dentro de 7 días del vencimiento); el servicio se activa solo cuando Bold confirma monto/moneda/entorno/comercio; un pago tardío de un cobro cerrado va a revisión; no se acredita dos veces.

## 4c. Flujo automático y operación (migración 246)
1. Venta completada → `fe_preparar_automaticas` crea un **borrador** (`origen = AUTOMATICA`) con los datos fiscales guardados del cliente. Nunca confirma ni emite.
2. Prerrevisión en «Por revisar»: el dueño corrige datos del comprador y confirma; solo entonces pasa a EN_COLA.
3. Worker `ejecutarCicloFE` (preparación → facturas → correos → alertas), un solo vuelo por instancia. Se dispara con `after()` al confirmar, dentro del cron diario y en `/api/fe/procesar` (GET/POST con `CRON_SECRET`) para un disparador externo frecuente. **Vercel Hobby solo permite cron diario**: para correr cada pocos minutos hace falta plan Pro o un disparador externo.
4. Tras un timeout se consulta primero el estado de la operación previa; un documento ENVIANDO sin `DoceId` pasa a ERROR_TECNICO con nota «consultar antes de reintentar» (KIAI no ha confirmado cómo consultar por clave de idempotencia).
5. Aceptación = CUFE + estado en `KIAI_ESTADOS_ACEPTADOS` (centralizado). Un estado simulado o desconocido nunca cuenta como aceptado.
6. Correo al cliente tras la aceptación (`fe_correo`, uno automático por documento) con XML y PDF si existen; reenvío manual máx. 5/día, solo facturas aceptadas, nunca crea otra factura.
7. Alertas del SuperAdmin (`fe_alerta`, deduplicadas por clave): rechazos, error técnico, documentos detenidos (umbral de horas), correos fallidos, cercanía al cambio de tramo de tarifa, credenciales KIAI (401/403, CRÍTICA), fallas de comunicación. Se reconocen/resuelven y se envían por correo a los destinatarios configurados en `/admin/kiai`.
8. Gestión de documentos en `/panel/facturacion`: filtros combinables (fecha, estado, tipo, número, CUFE, cliente, sede, profesional, medio de pago), orden, paginación, exportación CSV (neutraliza inyección de fórmulas), detalle con historial y estado de correo, PDF, XML y `mailto:`.
9. Devoluciones desde `/panel/pos/ventas`: ítems y cantidades, ajuste proporcional de comisión, estado de la factura original. La nota crédito se **prepara** y **no se envía a KIAI** hasta que KIAI confirme el procedimiento.

## 4d. Correos StylerNow → barbería tras cada pago
Dependen de la facturación propia de TAWILSTACK (migraciones 219–221, `src/lib/facturacion/*`), inactiva y sin proveedor confirmado. **No implementado**: queda pendiente hasta definir proveedor.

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
**Implementado, probado localmente y compilado:** todo lo de §4b y §4c salvo lo marcado como no probado en §4; adicional con estados; perfil tributario y bloqueo de producción; comprobante interno; borrador/confirmación idempotente; no retroceso de estados; aislamiento por barbería; devoluciones con comisión proporcional; consumo y tarifa por tramos.
**Validado en integración:** nada. No hay credenciales de Bold, Mercado Pago ni KIAI en pruebas.
**Desplegado / activo en producción:** nada. Producción sigue en la migración 221; las 222–226, 229–231 y 240–246 no están aplicadas, y 237–239 (motor contable) están en otra rama. `produccion_permitida` está en falso y `KIAI_FE_ENABLED` apagado.
**Variables de entorno necesarias:** `KIAI_FE_ENABLED`, `KIAI_BASE_URL`, `KIAI_API_KEY`; `BOLD_API_KEY`, `BOLD_SECRET_KEY`; `MERCADOPAGO_ENTORNO`, `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_OAUTH_PKCE`, `PAGOS_CIFRADO_CLAVE`; `RESEND_API_KEY`, `REMITENTE_CORREO`; `CRON_SECRET`.
**Pendiente de confirmación de KIAI:** preguntas 1–10 (nota crédito, propina, medios de pago, estados, webhooks, tarifas, consulta por idempotencia).
**Pendiente de credenciales/sandbox:** pago real con Bold del adicional; OAuth y pago (tarjeta y PSE) de Mercado Pago en sandbox; envío real de correos; habilitación DIAN por barbería.
**Pendiente de decisión del propietario:** plan de Vercel (cron frecuente), orden y ventana de aplicación de migraciones a producción (sin respaldo, por decisión expresa: Supabase Pro está pendiente), correos StylerNow→barbería (§4d).
**Pendiente de abogado:** ver `docs/legal/borradores_facturacion_pagos_2026_12_18.md`.
**Preexistente, sin relación:** errores de `tsc` en `admin/soporte/page.tsx`, `reserva/[id]/ics/route.ts` y tipos `PageProps/LayoutProps`.
