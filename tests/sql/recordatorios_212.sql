-- Prueba de la migración 212 (se ejecuta contra la base LOCAL; todo se revierte con rollback).
-- docker exec -i supabase_db_stylernow psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/recordatorios_212.sql
begin;
create temp table _i as select id from reserva where estado='CONFIRMADA' limit 1;
update reserva set hora_inicio = now()+interval '5 hours', hora_fin = now()+interval '6 hours', created_at = now()-interval '2 hours' where id=(select id from _i);
select public.notif_generar_programadas(24) \gset
select count(*) as filas_tras_1 from notificacion_outbox where idempotency_key like 'reserva:'||(select id from _i)||':recordatorio:%'; -- esperado ≥ 1
select public.notif_generar_programadas(24) \gset
select count(*) as filas_tras_2 from notificacion_outbox where idempotency_key like 'reserva:'||(select id from _i)||':recordatorio:%'; -- igual que filas_tras_1 (idempotente)
update reserva set created_at = now() - interval '5 minutes', estado = 'CONFIRMADA' where id=(select id from _i);
delete from notificacion_outbox where idempotency_key like 'reserva:'||(select id from _i)||':recordatorio:%';
select public.notif_generar_programadas(24) \gset
select count(*) as cita_recien_creada from notificacion_outbox where idempotency_key like 'reserva:'||(select id from _i)||':recordatorio:%'; -- esperado 0
rollback;
