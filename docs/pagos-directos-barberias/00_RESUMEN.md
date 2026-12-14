# 00 · Pagos directos a barberías y retiro de Mercado Pago — Resumen de la Fase 1

Fecha: 2026-12-14 · Alcance: auditoría y diseño. **No se modificó código, base de datos ni producción.**

## Decisión de negocio (recibida)
- **TAWILSTACK SAS** cobra sus servicios (suscripciones, renovaciones, adicionales) con **Bold**.
- Las **barberías** cobran directamente a sus clientes con sus propios medios (Nequi, llaves, cuenta bancaria). StylerNow solo muestra los datos, recibe el comprobante y registra la confirmación manual de la barbería. Sin custodia, sin Split Payments, sin Bold para esos fondos.
- **Mercado Pago se retira** como proveedor activo; el historial se conserva.

## Qué encontré
1. **Gran parte del flujo de pago directo ya existe y ya está en producción** (migraciones 194, 204, 205, 216, 223–227): medios Nequi/Daviplata/Bre-B/QR, comprobante en bucket privado con validación en servidor, verificación manual por el negocio, plazo de **60 min** con cancelación automática (pg_cron cada 5 min), bloqueo del horario con restricción en la base de datos y recordatorio al negocio.
2. **Faltan**: cuenta bancaria y llaves tipificadas con titular, activar cada medio por separado, PDF como comprobante, método y referencia declarados por el cliente, abrir la app del banco, contador de tiempo en el panel, permiso delegable para confirmar, y un ajuste para que el POS solo descuente pagos **verificados**.
3. **Mercado Pago**: ya está apagado en cobros de reservas, con **0 conexiones y 0 webhooks** en producción. Sigue en **58 archivos de `src/`** (+32 de pruebas, 34 migraciones históricas, 67 documentos).

## Documentos
| Archivo | Contenido |
|---|---|
| `01_INVENTARIO_MERCADOPAGO.md` | Las 58 referencias clasificadas por categoría con la acción propuesta |
| `02_AUDITORIA_LO_QUE_YA_EXISTE.md` | Requisito por requisito: existe / parcial / falta |
| `03_DISENO_Y_PLAN_DE_RETIRO.md` | Modelo de datos, flujos, plazo del cliente (decisión), retiro, riesgos, pruebas |

## Estado de lo ya publicado
Producción sigue como estaba: Bold en sandbox y activo, Mercado Pago presente en el código pero sin uso. **No se hizo ningún cambio de código en esta fase.** Un cambio previo de esta conversación (aviso «pago en proceso» de Bold) ya está en producción y no tiene relación con esta fase.

## Siguiente paso
Esperar tu respuesta a las cinco decisiones de la sección 11 de `03_DISENO_Y_PLAN_DE_RETIRO.md` y tu autorización de la Fase 2.
