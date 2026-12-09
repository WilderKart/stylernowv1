-- Prueba SQL de la migración 227 (recordatorio para verificar un pago directo).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/recordatorio_verificacion_227.sql
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a9270001-0000-4000-8000-000000000001', 'r_dueno@t.l', 'authenticated', 'authenticated'),
  ('a9270001-0000-4000-8000-000000000002', 'r_staff@t.l', 'authenticated', 'authenticated'),
  ('a9270001-0000-4000-8000-000000000003', 'r_c1@t.l', 'authenticated', 'authenticated'),
  ('a9270001-0000-4000-8000-000000000004', 'r_c2@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('a9270001-0000-4000-8000-000000000001', 'Dueño'), ('a9270001-0000-4000-8000-000000000002', 'Profesional'),
  ('a9270001-0000-4000-8000-000000000003', 'Cliente Uno'), ('a9270001-0000-4000-8000-000000000004', 'Cliente Dos')
on conflict (id) do update set nombre = excluded.nombre;
insert into public.staff (usuario_id, nombre) values ('a9270001-0000-4000-8000-000000000002', 'Profesional') on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b9270001-0000-4000-8000-00000000000a', 'a9270001-0000-4000-8000-000000000001', 'Neg Verif', 'recordatorio-neg-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
  ('b9270001-0000-4000-8000-00000000000a', 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO')
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id = 'b9270001-0000-4000-8000-00000000000a';
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c9270001-0000-4000-8000-000000000001', 'b9270001-0000-4000-8000-00000000000a', 'Sede', 'Calle 1', 'Cali', '{}'::jsonb, true);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, created_at) values
  ('d9270001-0000-4000-8000-000000000001', 'a9270001-0000-4000-8000-000000000002', 'b9270001-0000-4000-8000-00000000000a', 'c9270001-0000-4000-8000-000000000001', 'ACTIVO', true, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select 'd9270001-0000-4000-8000-000000000001', 'c9270001-0000-4000-8000-000000000001', d, '08:00', '20:00' from generate_series(0, 6) d;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e9270001-0000-4000-8000-000000000001', 'b9270001-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('a9270001-0000-4000-8000-000000000002', 'e9270001-0000-4000-8000-000000000001');
insert into public.negocio_medio_pago_directo (negocio_id, activo, nequi) values ('b9270001-0000-4000-8000-00000000000a', true, '3001112233')
on conflict (negocio_id) do update set activo = true, nequi = '3001112233';

create temp table t_r (n int, ok boolean, detalle text);
grant all on t_r to authenticated, anon;
create or replace function pg_temp.como(p_uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.como(text) to authenticated;
-- 224: el comprobante debe existir en Storage y ser del cliente; simula la subida del navegador.
create or replace function pg_temp.subir_comprobante(p_ruta text) returns void language sql security definer set search_path = pg_catalog as $$
  insert into storage.objects (bucket_id, name, owner_id)
  values ('pagos-directos', p_ruta, current_setting('request.jwt.claims', true)::json ->> 'sub') on conflict do nothing;
$$;
grant execute on function pg_temp.subir_comprobante(text) to authenticated;


-- El dueño tiene push activado (sin suscripción el outbox no encola PUSH).
insert into public.notificacion_push_suscripcion (usuario_id, endpoint, p256dh, auth)
values ('a9270001-0000-4000-8000-000000000001', 'https://fcm.googleapis.com/fcm/send/prueba-227', repeat('B', 87), repeat('A', 22));
-- El dueño apagó el correo de este aviso: como es esencial, el correo igual debe salir.
insert into public.notificacion_preferencia (usuario_id, evento, canal, activo)
values ('a9270001-0000-4000-8000-000000000001', 'NEGOCIO_PAGO_DIRECTO_POR_VENCER', 'EMAIL', false);

-- Cliente Uno crea tres reservas con comprobante.
set local role authenticated;
select pg_temp.como('a9270001-0000-4000-8000-000000000003');
do $$
declare
  r public.reserva;
  v_pago uuid;
  i int;
begin
  for i in 1..3 loop
    r := public.crear_reserva_autorizada('c9270001-0000-4000-8000-000000000001', array['e9270001-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 2)::text || ' ' || (9 + i)::text || ':00:00-05')::timestamptz, 'a9270001-0000-4000-8000-000000000002', 'recor-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    perform public.aceptar_politica_reserva(r.id);
    perform pg_temp.subir_comprobante(r.negocio_id::text || '/' || r.id::text || '/comprobante.png');
    v_pago := public.registrar_pago_directo_reserva(r.id, r.monto_total,
                r.negocio_id::text || '/' || r.id::text || '/comprobante.png', repeat(to_hex(i + 6), 64));
    perform set_config('app.p' || i, v_pago::text, true);
  end loop;
end $$;
reset role;

-- 1) El aviso inicial usa la versión 2: ya no dice que la cita está agendada.
insert into t_r select 1, count(*) = 6 and bool_and(cuerpo not ilike '%ya está agendada%' and cuerpo not ilike '%already confirmed%'),
  'plantillas v2 activas: ' || count(*)
  from public.notificacion_plantilla where codigo = 'NEGOCIO_PAGO_DIRECTO_REPORTADO' and negocio_id is null and activa and version = 2;

-- 2) Recién reportados (60 min por delante) no hay recordatorio.
insert into t_r select 2, public.notif_pago_directo_por_vencer() = 0, 'sin recordatorio con 60 min por delante';

-- Simula que pasaron 45 minutos para la reserva 1 (quedan 15), la 2 se verifica y la 3 ya venció.
update public.pago_reserva set created_at = now() - interval '45 minutes' where id in (current_setting('app.p1')::uuid, current_setting('app.p2')::uuid);
update public.reserva set expira_at = now() + interval '15 minutes' where id in (current_setting('app.r1')::uuid, current_setting('app.r2')::uuid);
update public.reserva set expira_at = now() - interval '1 minute' where id = current_setting('app.r3')::uuid;
set local role authenticated;
select pg_temp.como('a9270001-0000-4000-8000-000000000001');
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
reset role;

-- 3) Con 15 min restantes se avisa al dueño por correo, push y panel; solo para la reserva 1.
insert into t_r select 3, public.notif_pago_directo_por_vencer() = 1, 'un recordatorio generado';
insert into t_r select 4, array_agg(canal order by canal) = array['EMAIL', 'PANEL', 'PUSH'],
  'canales: ' || array_agg(canal order by canal)::text
  from public.notificacion_outbox
  where evento = 'NEGOCIO_PAGO_DIRECTO_POR_VENCER' and usuario_id = 'a9270001-0000-4000-8000-000000000001';
-- 4) El correo sale aunque el dueño lo apagó (evento esencial) y lleva hora de vencimiento y minutos.
insert into t_r select 5, estado <> 'OMITIDO_PREFERENCIA' and datos ? 'vence' and (datos ->> 'minutos')::int between 14 and 15
                         and datos ->> 'reserva_id' = current_setting('app.r1'),
  'correo: ' || estado || ' ' || datos::text
  from public.notificacion_outbox
  where evento = 'NEGOCIO_PAGO_DIRECTO_POR_VENCER' and canal = 'EMAIL';
-- 5) Una segunda pasada no repite el aviso.
insert into t_r select 6, public.notif_pago_directo_por_vencer() = 0
  and (select count(*) from public.notificacion_outbox where evento = 'NEGOCIO_PAGO_DIRECTO_POR_VENCER') = 3, 'sin duplicados';
-- 6) Los clientes y el staff no pueden ejecutarlo.
insert into t_r select 7, not has_function_privilege('authenticated', 'public.notif_pago_directo_por_vencer()', 'execute')
                     and not has_function_privilege('anon', 'public.notif_pago_directo_por_vencer()', 'execute'), 'sin permiso para authenticated/anon';
-- 7) Queda programado cada 5 minutos.
insert into t_r select 8, exists (select 1 from cron.job where jobname = 'pago_directo_por_vencer' and schedule = '2-59/5 * * * *'), 'cron programado';

select n, ok, detalle from t_r order by n;
do $$ begin
  if exists (select 1 from t_r where not ok) or (select count(*) from t_r) <> 8 then raise exception 'PRUEBA_227_FALLIDA'; end if;
end $$;
rollback;
