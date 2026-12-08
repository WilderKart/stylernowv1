# 06 · Servicio medible

## Catálogo de métricas encontradas (HEAD)
| Métrica | Origen | Granularidad | Tipo |
|---|---|---|---|
| Resumen del día, ranking de staff semanal | RPC `dashboard_resumen_dia`, `dashboard_ranking_staff_semana` (`src/app/panel/dashboard-actions.ts`) | Por negocio, día/semana | Funcional |
| Reservas | tabla `reserva` (estado, fechas) | Por negocio y reserva | Funcional |
| Reportes y tablero de administración | `src/app/admin/reportes`, `admin/tablero.ts`, migración 137 | Global y por negocio | Funcional |
| Visitas al perfil | migración 215 `registrar_visita_perfil` | Por negocio | Funcional |
| Libro/auditoría de acciones | `evento_auditoria` | Por evento | Trazabilidad |
| Errores | Sentry | Por evento | Operativa |

Periodicidad: consulta bajo demanda; retención no definida; sin alertas por umbral ni informe periódico por tenant.

## Medición de consumo cloud por negocio
**No existe.** No hay medición de almacenamiento por tenant, solicitudes, ancho de banda ni uso de cómputo por negocio; solo existen límites de plan (profesionales, sedes). Las métricas de la tabla son funcionales, no de consumo del recurso cloud.

## Instrumentación mínima propuesta (no invasiva, sin cobros)
`evidencias/uso_por_negocio_borrador.sql` define la vista `v_uso_por_negocio` (`security_invoker = true`, respeta RLS): profesionales, sedes, servicios, reservas totales y del mes. Verificación realizada: se creó dentro de una transacción con `ROLLBACK` en la base local (compila; devuelve 0 filas por no haber datos; `reloptions = security_invoker=true`). **No es una migración, no está aplicada y no mide almacenamiento ni solicitudes.** No incluye créditos de IA, WhatsApp ni cobros.

## Brechas
1. Medir almacenamiento por negocio (carpeta `negocio_id` en `storage.objects`) y solicitudes; 2. definir retención e integridad de métricas; 3. informe mensual por tenant; 4. alertas de cuota. Estado: PARCIAL.
