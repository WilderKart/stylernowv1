-- Prueba SQL de la migración 223 (pago directo pendiente de verificación).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/pago_directo_verificacion_223.sql
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a9230001-0000-4000-8000-000000000001', 'v_dueno@t.l', 'authenticated', 'authenticated'),
  ('a9230001-0000-4000-8000-000000000002', 'v_staff@t.l', 'authenticated', 'authenticated'),
  ('a9230001-0000-4000-8000-000000000003', 'v_c1@t.l', 'authenticated', 'authenticated'),
  ('a9230001-0000-4000-8000-000000000004', 'v_c2@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('a9230001-0000-4000-8000-000000000001', 'Dueño'), ('a9230001-0000-4000-8000-000000000002', 'Profesional'),
  ('a9230001-0000-4000-8000-000000000003', 'Cliente Uno'), ('a9230001-0000-4000-8000-000000000004', 'Cliente Dos')
on conflict (id) do update set nombre = excluded.nombre;
insert into public.staff (usuario_id, nombre) values ('a9230001-0000-4000-8000-000000000002', 'Profesional') on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b9230001-0000-4000-8000-00000000000a', 'a9230001-0000-4000-8000-000000000001', 'Neg Verif', 'verif-neg-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
  ('b9230001-0000-4000-8000-00000000000a', 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO')
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id = 'b9230001-0000-4000-8000-00000000000a';
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c9230001-0000-4000-8000-000000000001', 'b9230001-0000-4000-8000-00000000000a', 'Sede', 'Calle 1', 'Cali', '{}'::jsonb, true);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, created_at) values
  ('d9230001-0000-4000-8000-000000000001', 'a9230001-0000-4000-8000-000000000002', 'b9230001-0000-4000-8000-00000000000a', 'c9230001-0000-4000-8000-000000000001', 'ACTIVO', true, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select 'd9230001-0000-4000-8000-000000000001', 'c9230001-0000-4000-8000-000000000001', d, '08:00', '20:00' from generate_series(0, 6) d;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e9230001-0000-4000-8000-000000000001', 'b9230001-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('a9230001-0000-4000-8000-000000000002', 'e9230001-0000-4000-8000-000000000001');
insert into public.negocio_medio_pago_directo (negocio_id, activo, nequi) values ('b9230001-0000-4000-8000-00000000000a', true, '3001112233')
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

-- Cliente Uno crea cinco reservas (horas distintas) y reporta comprobante en las cuatro primeras.
set local role authenticated;
select pg_temp.como('a9230001-0000-4000-8000-000000000003');
do $$
declare
  r public.reserva;
  v_pago uuid;
  i int;
begin
  for i in 1..5 loop
    r := public.crear_reserva_autorizada('c9230001-0000-4000-8000-000000000001', array['e9230001-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 2)::text || ' ' || (9 + i)::text || ':00:00-05')::timestamptz, 'a9230001-0000-4000-8000-000000000002', 'verif-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    if i <= 4 then
      perform public.aceptar_politica_reserva(r.id);
      perform pg_temp.subir_comprobante(r.negocio_id::text || '/' || r.id::text || '/comprobante.png');
      v_pago := public.registrar_pago_directo_reserva(r.id, r.monto_total,
                  r.negocio_id::text || '/' || r.id::text || '/comprobante.png', repeat(to_hex(i), 64));
      perform set_config('app.p' || i, v_pago::text, true);
    end if;
  end loop;
end $$;
reset role;

-- 1) Subir el comprobante NO confirma: la reserva sigue PENDIENTE_PAGO y el pago queda REPORTADO.
insert into t_r select 1, r.estado = 'PENDIENTE_PAGO' and p.estado = 'REPORTADO', 'comprobante no confirma: ' || r.estado || '/' || p.estado
  from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r1')::uuid;

-- 2) El bloqueo se extiende al plazo por defecto (120 min) sin pasar la hora de la cita.
insert into t_r select 2, r.expira_at between now() + interval '119 minutes' and now() + interval '121 minutes' and r.expira_at <= r.hora_inicio,
  'vence en el plazo: ' || coalesce(r.expira_at::text, 'null')
  from public.reserva r where r.id = current_setting('app.r1')::uuid;

-- 3) El cliente no puede verificar su propio pago.
set local role authenticated;
select pg_temp.como('a9230001-0000-4000-8000-000000000003');
do $$
declare v_msg text;
begin
  begin perform public.verificar_pago_reserva(current_setting('app.p1')::uuid);
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (3, coalesce(v_msg, '') like '%NO_AUTORIZADO%', coalesce(v_msg, 'el cliente verificó su propio pago'));
end $$;

-- 4) El dueño verifica → pago VERIFICADO y reserva CONFIRMADA sin vencimiento.
select pg_temp.como('a9230001-0000-4000-8000-000000000001');
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);
reset role;
insert into t_r select 4, r.estado = 'CONFIRMADA' and r.expira_at is null and p.estado = 'VERIFICADO', 'verificar confirma: ' || r.estado || '/' || p.estado
  from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r1')::uuid;

-- 5) Sin verificación a tiempo → CANCELADA con motivo VERIFICACION_VENCIDA (no se ofrece recuperar el turno).
update public.reserva set expira_at = now() - interval '1 minute' where id = current_setting('app.r2')::uuid;
-- 6) Bloqueo de 10 min sin comprobante vencido → sigue siendo PAGO_EXPIRADO.
update public.reserva set expira_at = now() - interval '1 minute' where id = current_setting('app.r5')::uuid;
select public.expirar_reservas_vencidas();
insert into t_r select 5, r.estado = 'CANCELADA' and r.cancelado_motivo = 'VERIFICACION_VENCIDA', 'vencida: ' || r.estado || '/' || coalesce(r.cancelado_motivo, '')
  from public.reserva r where r.id = current_setting('app.r2')::uuid;
insert into t_r select 6, r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_EXPIRADO', 'sin comprobante: ' || r.estado || '/' || coalesce(r.cancelado_motivo, '')
  from public.reserva r where r.id = current_setting('app.r5')::uuid;

-- 7) Verificar después de vencida registra el dinero recibido pero NO revive la cita.
set local role authenticated;
select pg_temp.como('a9230001-0000-4000-8000-000000000001');
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
reset role;
insert into t_r select 7, r.estado = 'CANCELADA' and p.estado = 'VERIFICADO', 'verificada tarde: ' || r.estado || '/' || p.estado
  from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r2')::uuid;

-- 8) El dueño puede rechazar un comprobante antes de confirmar → CANCELADA por PAGO_NO_VERIFICADO.
set local role authenticated;
select pg_temp.como('a9230001-0000-4000-8000-000000000001');
select public.anular_cita_por_pago_invalido(current_setting('app.r3')::uuid, 'El comprobante no corresponde a ninguna transferencia');
reset role;
insert into t_r select 8, r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_NO_VERIFICADO' and p.estado = 'RECHAZADO', 'rechazo previo: ' || r.estado || '/' || p.estado
  from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r3')::uuid;

-- 9) Mientras está pendiente, el turno sigue apartado: otro cliente no puede reservar la misma hora.
set local role authenticated;
select pg_temp.como('a9230001-0000-4000-8000-000000000004');
do $$
declare v_msg text;
begin
  begin
    perform public.crear_reserva_autorizada('c9230001-0000-4000-8000-000000000001', array['e9230001-0000-4000-8000-000000000001']::uuid[],
      ((current_date + 2)::text || ' 13:00:00-05')::timestamptz, 'a9230001-0000-4000-8000-000000000002', 'verif-otro', true);
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (9, v_msg is not null, coalesce(v_msg, 'reservó un turno apartado'));
end $$;
reset role;

-- 10) El plazo es configurable y acotado (15 min a 24 h).
do $$
declare v_msg text;
begin
  begin update public.negocio_medio_pago_directo set plazo_verificacion_min = 10 where negocio_id = 'b9230001-0000-4000-8000-00000000000a';
  exception when check_violation then v_msg := 'rechazado'; end;
  insert into t_r values (10, v_msg = 'rechazado', coalesce(v_msg, 'aceptó un plazo de 10 minutos'));
end $$;

-- 11) Cron cada 5 minutos para el vencimiento.
insert into t_r select 11, count(*) = 1, 'cron reservas_vencer' from cron.job where jobname = 'reservas_vencer' and schedule = '*/5 * * * *';

-- 12) anon no puede verificar ni vencer reservas.
insert into t_r select 12, not has_function_privilege('anon', 'public.verificar_pago_reserva(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.expirar_reservas_vencidas()', 'execute'), 'permisos';

select n, ok, detalle from t_r order by n;
do $$ begin
  if exists (select 1 from t_r where not ok) or (select count(*) from t_r) <> 12 then raise exception 'PRUEBA_223_FALLIDA'; end if;
end $$;
rollback;
