# H-08 · Reconciliación de migraciones (2026-11-29) — CERRADO

- Efectos verificados en producción el 2026-11-29: 207 (columna `reserva.monto_anticipo_base`, trigger y función), 208 (TERMINOS v5 con «resto del servicio»), `210_horario_heredado_de_la_sede` (columna `disponibilidad.heredado` y 2 triggers).
- Registradas en `supabase_migrations.schema_migrations` (autorizado por el propietario): `20261127022000` (207), `20261127025000` (208), `20261127041000` (210 horario). Las 4 filas 207/208/210/210 existen.
- Dos archivos con prefijo 210: no se renombran (ambos aplicados). Siguiente número libre: **212**. Antes de crear una migración, listar `supabase/migrations` y `schema_migrations`.
- **2026-12-08 (punto 10 del programa de cierre):** `210_horario_heredado_de_la_sede.sql` se renombró a `2101_horario_heredado_de_la_sede.sql` porque dos archivos con la misma versión impiden crear una base desde cero (`supabase start` falla con `duplicate key … schema_migrations_pkey (version)=(210)`). El orden se conserva (`210_…` < `2101_…` < `211_…`) y no cambia nada en producción, que registra estas migraciones por marca de tiempo (`20261127041000`). Siguientes números libres: 225 en adelante (230–239 los usa el módulo contable).
- Script usado: `supabase/scripts/registrar_migraciones_207_208_210h.sql` (idempotente).
