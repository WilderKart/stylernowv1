# 05 · Rápida elasticidad y capacidad

> Restricción del propietario: **no se contrata, activa ni recomienda comprar nada ahora.** Lo de este documento es diagnóstico e información.

## 1. Capacidad demostrable con el estado/plan actual — NO DEMOSTRADA

| Dato | Estado |
|---|---|
| Plan de Supabase | **Free** (confirmado por la organización en sesiones anteriores) |
| Plan de Vercel | **Sin confirmar**; la API disponible no lo expone. El propietario debe aportar captura (ver 09) |
| Límites exactos de cómputo, memoria, concurrencia, conexiones, almacenamiento y transferencia | **No verificados hoy**: deben tomarse de la documentación oficial y de las consolas del propietario; no cito cifras sin fuente |
| Autoscaling habilitado | No hay evidencia de configuración; Vercel gestiona el cómputo de funciones y Supabase Free usa una instancia fija |
| Prueba de carga | **NO EJECUTADA**: exige autorización para no afectar a terceros ni generar costos; el stack local no es representativo del proveedor |
| Throttling/límites en la aplicación | Existen límites de intentos y antiabuso (`prueba_antiabuso_135.sql`); sin cola de trabajos propia salvo `pg_cron` y outbox |
| Alertas de capacidad | No evidenciadas (Sentry cubre errores, no capacidad) |

**Qué escala solo, qué requiere acción manual y qué no escala (hipótesis a verificar con consola):** el cómputo de las funciones de la aplicación lo gestiona Vercel; la base de datos en Free tiene recursos fijos y se pausa por inactividad según el plan; el almacenamiento tiene cuota. Cambiar de plan es una acción manual, **no** elasticidad automática.

**Distinción necesaria:** escalabilidad vertical/horizontal ≠ elasticidad automática ≠ poder contratar un plan mayor. Con el plan actual solo se puede afirmar lo último de forma limitada; el expediente no debe presentarlo como cumplimiento.

## 2. Capacidad prevista para producción — PLANIFICADA / NO IMPLEMENTADA

Información, sin contratar (cifras públicas consultadas en sesiones anteriores; **reconfirmar antes de decidir**):
| Opción | Costo aprox. | Aporte |
|---|---|---|
| Supabase Pro | ≈ 25 USD/mes | Respaldos diarios, más recursos |
| Supabase Pro + PITR | + ≈ 100 USD/mes | Recuperación a un instante |
| Vercel Pro | ≈ 20 USD/mes por usuario | Licencia comercial, más límites |

Plan de demostración futura (al contratar): prueba de carga controlada en un entorno de preparación, con métricas del proveedor, y captura de la configuración de escalado del plan.

## Brecha explícita
Sin pruebas de carga ni configuración verificada, la característica **no puede declararse demostrada** y el contador no debe apoyarse en las promesas de escalabilidad del proveedor.
