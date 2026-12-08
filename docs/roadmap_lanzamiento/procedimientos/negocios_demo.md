# Negocios de demostración

## Análisis (2026-12-05, solo lectura)

- Hay tres negocios ficticios en producción. **No contaminan** datos ni métricas reales: no hay reservas, pagos ni suscripciones que se mezclen con los de negocios reales, y los paneles filtran por negocio.
- Sí interfieren en lo **visible**: siguen apareciendo en el directorio público y la portada, y tienen comisión del 10 %.
- Eliminarlos obliga a borrar en cascada manual unas 60 tablas con claves foráneas sin `ON DELETE CASCADE`; es posible pero arriesgado y irreversible.

## Recomendación (D‑05, **no ejecutada**, requiere autorización)

**Suspender** (reversible) en lugar de borrar: usar la acción de SuperAdmin `suspenderNegocio`, que los saca del directorio y de la portada sin tocar sus datos. Antes: identificar los tres por id, confirmar que ninguno es real y fijar su comisión en 0.

Reversión: reactivarlos con la misma pantalla de SuperAdmin.

## Cómo crear negocios de prueba sin tocar los reales

- Entorno local: `npm run e2e:preparar` y `scripts/entorno-local`.
- Producción: crear un negocio marcado de prueba y suspenderlo (o dejarlo fuera del directorio) al terminar. Pendiente de definir un mecanismo reproducible en producción; mientras tanto no se hace.

## Reglas

- No borrar datos de prueba hasta que el propietario diga «listo».
- No tocar la única cuenta SuperAdmin.
- Los datos de demostración nunca deben entrar en métricas reales: el filtro por bandera de demostración es una tarea pendiente (T‑F4‑).
