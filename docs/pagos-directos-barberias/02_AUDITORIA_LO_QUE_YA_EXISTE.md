# 02 · Auditoría: qué del nuevo modelo de pagos ya existe y qué falta

Fecha: 2026-12-14 · Rama `feat/pagos-bold` (commit `90c26b9`) · Producción: Supabase `wxokamgnrpyhobkqjylm`, migraciones hasta la **228** aplicadas (incluye 222–227, ver nota). **Esta fase no modifica código ni base de datos.**

> Nota: un resumen anterior daba 222–227 como pendientes en producción. La consulta a `supabase_migrations.schema_migrations` del 2026-12-14 muestra que **sí están aplicadas** (222, 224, 225, 226, 223, 227 y 228). Esta auditoría se basa en lo consultado hoy.

## Conclusión corta

**Más de la mitad del modelo pedido ya está construido y aplicado en producción**: pago directo por transferencia, comprobante, bucket privado, verificación manual por el negocio, plazo de 60 minutos con cancelación automática, recordatorio al negocio, saldo pendiente y bloqueo del horario con restricción en base de datos. Lo que **falta** es acotado: medios de pago con **cuenta bancaria** y llaves tipificadas, activación por medio, **PDF** como comprobante, método y referencia declarados por el cliente, contador de tiempo en el panel, permisos de «usuario autorizado», y un ajuste de contabilización en el POS. Además hay que **retirar Mercado Pago** (ver `01_INVENTARIO_MERCADOPAGO.md`).

## 1. Medios de pago de la barbería

| Requisito | Estado | Dónde |
|---|---|---|
| Nequi (celular) | **Existe** (sin nombre del titular ni instrucciones propias) | `negocio_medio_pago_directo.nequi` |
| Daviplata | Existe (no estaba en el pedido) | `.daviplata` |
| Llave Bre-B | Existe como un solo texto, sin tipo de llave, entidad ni titular | `.llave_breb` |
| QR en bucket privado | Existe | `.qr_path`, bucket `pagos-directos` |
| Enlace de pago | Existe | `.link_pago` (https) |
| Instrucciones | Existe, **una sola** para todos los medios (500 caracteres) | `.instrucciones` |
| **Cuenta bancaria** (entidad, tipo, número, titular) | **FALTA** | — |
| **Tipo de llave** (celular, correo, documento, alfanumérica), entidad y titular | **FALTA** | — |
| **Activar/desactivar cada medio por separado** | **FALTA**: hay un solo interruptor `activo` para todo | — |
| Varios medios a la vez | Existe (se muestran todos los llenados) | pantalla del cliente |
| Aislado por negocio con RLS | **Existe** (solo dueño o SUPERSU; el cliente los recibe solo por `medios_pago_directo_para_reserva` de su propia reserva) | migración 194 |
| No pedir contraseñas ni OTP | Cumple (no hay campos de ese tipo) | — |

## 2. Experiencia del cliente

| Requisito | Estado |
|---|---|
| Reserva normal (servicio, barbero, fecha, precio, anticipo) | Existe |
| «Pagar anticipo / pago total» | Existe (`SelectorModoPago`) |
| Panel con medios de la barbería, monto exacto, referencia `CITA-XXXXXX` | Existe (`pago-directo.tsx`) |
| Botón de copiar cada dato | Existe |
| Nombre de la barbería, servicio, valor restante | Existe en el resumen de pago |
| **Abrir la app del banco o Nequi** | **FALTA** (no hay enlace profundo; solo copiar) |
| No simula pago ni afirma haber recibido dinero | Cumple: la cita queda «pendiente de verificación» y se avisa que el dinero va directo al negocio |
| **Nombre del titular** visible junto al dato de pago | **FALTA** (no se guarda) |
| Aviso «información importante» del pago directo con aceptación | Existe (`aceptar_informacion_pago_directo`) |

## 3. Comprobante

| Requisito | Estado | Detalle |
|---|---|---|
| Subir imagen | Existe | PNG, JPEG, WEBP, **máx. 2 MB**, validado por bytes mágicos y SHA-256 en el servidor (migración 224) |
| **Subir PDF** | **FALTA** | El bucket y el validador solo admiten imágenes |
| Indicar valor pagado | Existe (`monto_reportado`; debe ser ≥ anticipo y ≤ total) | |
| **Seleccionar método utilizado** | **FALTA** | `pago_reserva.metodo` es `TRANSFERENCIA_DIRECTA`, no el medio concreto |
| **Referencia de transacción** (del banco) | **FALTA** | solo existe `referencia_corta`, generada por StylerNow |
| Registrar reserva, negocio, cliente, esperado, declarado, fecha, archivo, estado | Existe | `pago_reserva` |
| Bucket privado, sin URL pública, URL firmada | Existe | `pagos-directos`, URL firmada a 30 min |
| Mismo comprobante no se reutiliza | Existe | índice único por `(negocio_id, comprobante_hash)` |
| Retención y purga | Existe | 18 meses, cron diario (migración 226) |

## 4. Estados y bloqueo del horario

Estados que ya existen (en español) frente a los propuestos:

| Propuesto | Equivalente actual | Cómo se deriva |
|---|---|---|
| `PENDING_PAYMENT` | reserva `PENDIENTE_PAGO` sin `pago_reserva` | ventana de 10 min (`expira_at`, migración 008) |
| `AWAITING_CONFIRMATION` | reserva `PENDIENTE_PAGO` + `pago_reserva.estado = REPORTADO` | `expira_at = envío + plazo del negocio` (223) |
| `CONFIRMED` | reserva `CONFIRMADA` + `pago_reserva.VERIFICADO` | `verificar_pago_reserva` |
| `REJECTED` | `pago_reserva.RECHAZADO` (con motivo ≥ 10 caracteres) y cita `CANCELADA` | `anular_cita_por_pago_invalido` |
| `EXPIRED` | reserva `CANCELADA` con motivo `VERIFICACION_VENCIDA` o `PAGO_EXPIRADO` | `expirar_reservas_vencidas` |
| `CANCELLED` | reserva `CANCELADA` | — |

**Recomendación:** no crear un enum nuevo; añadir una vista derivada con esos nombres para el panel y los informes. Cambiar los estados de `reserva` afectaría calendario, POS, notificaciones y recordatorios.

| Requisito | Estado |
|---|---|
| Plazo de **60 min** para que la barbería verifique, contado desde el envío | **Existe**: `negocio_medio_pago_directo.plazo_verificacion_min`, **60 por defecto**, configurable entre 15 min y 24 h, nunca más allá de la hora de la cita (223) |
| Bloqueo en la base de datos, no visual | **Existe**: restricción `EXCLUDE USING gist` sobre `(staff_id, rango)` para `PENDIENTE_PAGO`, `CONFIRMADA`, `EN_CURSO` (008); `HORARIO_NO_DISPONIBLE` si hay choque |
| Dos clientes simultáneos | **Cubierto** por esa restricción (una de las dos inserciones falla) |
| Liberación aunque el cliente cierre el navegador | **Existe**: `expirar_reservas_vencidas()` con **pg_cron cada 5 min** (223), además del cron diario y de cada intento de reserva |
| Notificación a la barbería | **Existe**: aviso inicial y «por vencer» (≤ 20 min), por correo, push y panel (227) |
| **Contador de tiempo restante en el panel** | **FALTA**: `vista-pagos.tsx` no muestra el tiempo restante |
| Notificación al cliente al confirmar, rechazar o vencer | **Por verificar** en Fase 2 (existen plantillas de notificación; no se auditó cada evento) |
| Historial conservado al expirar | Existe (la reserva se cancela, no se borra) |

## 5. Panel de la barbería para confirmar

| Requisito | Estado |
|---|---|
| Lista de solicitudes con cliente, servicio, barbero, cita, valor pedido y declarado, comprobante, hora de envío | Existe en `/panel/pagos` (**por revisar** que muestre el barbero y el método, que hoy no se guarda) |
| **Confirmar pago** («Verificar: llegó el dinero») | Existe (`verificar_pago_reserva`, idempotente, con auditoría) |
| **Rechazar comprobante** con motivo | Existe (`anular_cita_por_pago_invalido`), pero **cancela la cita**; el pedido es liberar el horario, lo cual coincide |
| Quién lo hizo, fecha y hora | Existe (`revisado_por`, `revisado_at`, `evento_auditoria`) |
| **«Propietario o usuario autorizado»** | **FALTA**: hoy solo el dueño o SUPERSU (`_es_dueno_o_supersu`); no hay permiso delegable para un administrador de sede o recepción |
| Barberos y clientes no pueden confirmar | Cumple |

## 6. Anticipos, saldos y separación contable

| Requisito | Estado |
|---|---|
| Anticipo, pago completo, saldo pendiente | Existe (`reserva.monto_sena`, `cliente_saldo_pendiente`, modo «solo anticipo / total») |
| Pagos parciales según configuración | Parcial: el monto declarado debe ser ≥ anticipo; no hay abonos sucesivos |
| Distinguir esperado / declarado / **confirmado por la barbería** / saldo | Parcial: `monto_esperado`, `monto_reportado` y `estado`. **No hay columna de monto confirmado** (la barbería hoy confirma el declarado) |
| **No tomar como recibido un pago no confirmado** | **Discrepancia**: `_anticipo_descontado_reserva` (194) descuenta en el POS el monto **REPORTADO**, no solo el VERIFICADO. Con la 223 la cita no llega al POS sin verificación, pero la función debe exigir `VERIFICADO` |
| Sin factura ni ingreso de TAWILSTACK por estos pagos | **Cumple por diseño**: `pago_reserva` no escribe en `pago`, `libro_movimiento` ni facturación (verificado por búsqueda en migraciones); falta una **prueba automática** que lo garantice |
| Marca clara «pago directo externo» en el historial de la barbería | Parcial: se distingue por tabla; falta rotularlo en las pantallas financieras del negocio |

## 7. Mercado Pago hoy

- **El cobro de reservas con MP ya está apagado por defecto** (`COBRO_RESERVAS_MERCADOPAGO` fuera de alcance, el servidor lo rechaza).
- En producción: **0 conexiones OAuth** (`conexion_pago_negocio`), **0 webhooks de MP**, 1 cobro `MERCADOPAGO` en `RECHAZADO` (QA). Por eso retirarlo no deja procesos pendientes.
- MP sigue **vivo en el código** en 58 archivos de `src/`: checkout de planes y adicionales (`modal-pago-mercadopago`, `modal-actions`, `cobro.ts`), OAuth, webhooks, reembolsos, sincronización, consola `/admin/mercadopago`, textos y pruebas. Detalle en `01_INVENTARIO_MERCADOPAGO.md`.
- Los adicionales, Mi Marca, sede extra, WhatsApp y Ads aparecen en el inventario porque ofrecen pagar con MP; estos son ingresos de TAWILSTACK y **pasarían a Bold** (flujo de plataforma), sujetos a que esas funciones sigan fuera de alcance como hoy.

## 8. Bold (se conserva)

Bold API Link sigue como proveedor oficial de TAWILSTACK: suscripciones, renovaciones, planes, barberos adicionales. Las pruebas en sandbox quedaron documentadas en `docs/pagos-bold/04_RELEASE_PRODUCCION_SANDBOX.md`. No se modifica en esta fase y no se usa para cobros de las barberías.

## 9. Riesgos y observaciones

1. **Producción ya corre** el modelo de verificación en 60 min (223–227). Cualquier cambio en `registrar_pago_directo_reserva` o `expirar_reservas_vencidas` debe hacerse con reversión y pruebas, porque protege el calendario.
2. Los datos de cuenta (número de cuenta, titular) son **datos personales/financieros sensibles**: la RLS actual es suficiente para el negocio, pero hay que decidir si el número de cuenta se guarda en texto o cifrado (propuesta en `03`).
3. `pago_reserva.metodo` tiene un `CHECK` con `WOMPI` y `MERCADO_PAGO` como valores permitidos; se conservan por historial, pero no deben poder crearse nuevos.
4. 3 filas en `pago_reserva` en producción, todas `REPORTADO` (probablemente de pruebas, no verificado): **no se tocan** sin tu «listo».
