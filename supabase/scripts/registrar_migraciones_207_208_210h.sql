-- H-08 · Registro de migraciones ya aplicadas en producción pero ausentes de schema_migrations.
-- NO se ejecuta automáticamente. Solo inserta filas de historial (no cambia esquema ni datos de negocio).
-- Antes de correrlo, confirmar en la base que sus efectos existen (consultas de verificación abajo).
-- Ejecutar con autorización del dueño, en el SQL Editor de Supabase.

-- Verificación previa (deben devolver filas / true):
--   207: select prosrc like '%2%' from pg_proc where proname = 'crear_reserva' limit 1;  -- revisar contra 207_*.sql
--   208: revisar columnas/funciones creadas en 208_terminos_cancelacion_negocio_y_resto_del_servicio.sql
--   210h: revisar objetos de 210_horario_heredado_de_la_sede.sql

insert into supabase_migrations.schema_migrations (version, name)
select v.version, v.name
from (values
  ('20261127022000', '207_cancelacion_negocio_2h_y_devolucion_con_pago_total'),
  ('20261127025000', '208_terminos_cancelacion_negocio_y_resto_del_servicio'),
  ('20261127041000', '210_horario_heredado_de_la_sede')
) as v(version, name)
where not exists (select 1 from supabase_migrations.schema_migrations m where m.version = v.version);
