-- Prueba de la migración 213 (base LOCAL; todo se revierte con rollback). Cada NOTICE 'OK ...' / 'FALLA ...' es un resultado.
-- docker exec -i supabase_db_stylernow psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/lista_espera_213.sql
begin;
do $$
declare
  r public.reserva; ca uuid; cb uuid; cc uuid; ea uuid; eb uuid; n integer; est text; v_hay integer;
begin
  select * into r from public.reserva where estado = 'CONFIRMADA' limit 1;
  select id into ca from public.perfil where id <> r.cliente_id order by id limit 1;
  select id into cb from public.perfil where id not in (r.cliente_id, ca) order by id limit 1;
  select id into cc from public.perfil where id not in (r.cliente_id, ca, cb) order by id limit 1;
  if r.id is null or ca is null or cb is null then raise exception 'FALTAN DATOS LOCALES'; end if;

  update public.reserva set hora_inicio = now() + interval '3 days', hora_fin = now() + interval '3 days 1 hour' where id = r.id;
  r.hora_inicio := now() + interval '3 days';
  perform set_config('t.dia', ((now() + interval '3 days') at time zone 'America/Bogota')::date::text, true);

  -- A se anota primero, B después (FIFO)
  insert into public.lista_espera (cliente_id, negocio_id, sede_id, servicio_ids, fecha_deseada_inicio, fecha_deseada_fin, orden_fifo)
    values (ca, r.negocio_id, r.sede_id, array[gen_random_uuid()], current_setting('t.dia')::date, current_setting('t.dia')::date, now() - interval '2 hours') returning id into ea;
  insert into public.lista_espera (cliente_id, negocio_id, sede_id, servicio_ids, fecha_deseada_inicio, fecha_deseada_fin, orden_fifo)
    values (cb, r.negocio_id, r.sede_id, array[gen_random_uuid()], current_setting('t.dia')::date, current_setting('t.dia')::date, now() - interval '1 hour') returning id into eb;

  -- Se cancela la cita → solo A (la primera) debe quedar NOTIFICADA
  update public.reserva set estado = 'CANCELADA' where id = r.id;
  select estado::text into est from public.lista_espera where id = ea;
  raise notice '% primera en la fila notificada (estado=%)', case when est = 'NOTIFICADA' then 'OK   ' else 'FALLA' end, est;
  select estado::text into est from public.lista_espera where id = eb;
  raise notice '% segunda sigue ACTIVA (estado=%)', case when est = 'ACTIVA' then 'OK   ' else 'FALLA' end, est;
  select count(*) into n from public.notificacion_outbox where idempotency_key like 'lista_espera:' || ea || ':cupo:%';
  raise notice '% aviso encolado para la primera (filas=%)', case when n >= 1 then 'OK   ' else 'FALLA' end, n;
  select count(*) into n from public.notificacion_outbox where idempotency_key like 'lista_espera:' || eb || ':cupo:%';
  raise notice '% ningún aviso para la segunda (filas=%)', case when n = 0 then 'OK   ' else 'FALLA' end, n;

  -- Ventana de 15 minutos
  update public.lista_espera set notificado_at = now() - interval '20 minutes' where id = ea;
  perform public.lista_espera_vencer();
  select estado::text into est from public.lista_espera where id = ea;
  raise notice '% vence la ventana de 15 min (estado=%)', case when est = 'EXPIRADA_VENTANA' then 'OK   ' else 'FALLA' end, est;

  -- Límite de 5 entradas activas por cliente
  delete from public.lista_espera where cliente_id = cc;
  v_hay := 0;
  for i in 1..6 loop
    begin
      insert into public.lista_espera (cliente_id, negocio_id, sede_id, servicio_ids, fecha_deseada_inicio, fecha_deseada_fin)
        values (cc, r.negocio_id, r.sede_id, array[gen_random_uuid()], current_date + i, current_date + i);
      v_hay := v_hay + 1;
    exception when sqlstate 'P0001' then
      null;
    end;
  end loop;
  raise notice '% solo se aceptan 5 entradas activas (aceptadas=%)', case when v_hay = 5 then 'OK   ' else 'FALLA' end, v_hay;

  -- Resumen: sin sesión no autoriza
  begin
    perform 1 from public.lista_espera_resumen(r.negocio_id);
    raise notice 'FALLA el resumen respondió sin acceso interno';
  exception when sqlstate '42501' then
    raise notice 'OK    el resumen rechaza a quien no es del negocio';
  end;
end $$;
rollback;
