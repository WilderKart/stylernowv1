-- Prueba SQL de la migración 226 (retención de comprobantes: archivo a los 18 meses de la cita, registro conservado).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/retencion_comprobantes_226.sql
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a9260001-0000-4000-8000-000000000001', 'r226_dueno@t.l', 'authenticated', 'authenticated'),
  ('a9260001-0000-4000-8000-000000000002', 'r226_staff@t.l', 'authenticated', 'authenticated'),
  ('a9260001-0000-4000-8000-000000000003', 'r226_c1@t.l', 'authenticated', 'authenticated'),
  ('a9260001-0000-4000-8000-000000000004', 'r226_c2@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('a9260001-0000-4000-8000-000000000001', 'Dueño'), ('a9260001-0000-4000-8000-000000000002', 'Profesional'),
  ('a9260001-0000-4000-8000-000000000003', 'Cliente Uno'), ('a9260001-0000-4000-8000-000000000004', 'Cliente Dos')
on conflict (id) do update set nombre = excluded.nombre;
insert into public.staff (usuario_id, nombre) values ('a9260001-0000-4000-8000-000000000002', 'Profesional') on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b9260001-0000-4000-8000-00000000000a', 'a9260001-0000-4000-8000-000000000001', 'Neg 226', 'reten226-neg-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
  ('b9260001-0000-4000-8000-00000000000a', 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO')
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id = 'b9260001-0000-4000-8000-00000000000a';
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c9260001-0000-4000-8000-000000000001', 'b9260001-0000-4000-8000-00000000000a', 'Sede', 'Calle 1', 'Cali', '{}'::jsonb, true);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, created_at) values
  ('d9260001-0000-4000-8000-000000000001', 'a9260001-0000-4000-8000-000000000002', 'b9260001-0000-4000-8000-00000000000a', 'c9260001-0000-4000-8000-000000000001', 'ACTIVO', true, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select 'd9260001-0000-4000-8000-000000000001', 'c9260001-0000-4000-8000-000000000001', d, '08:00', '20:00' from generate_series(0, 6) d;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e9260001-0000-4000-8000-000000000001', 'b9260001-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('a9260001-0000-4000-8000-000000000002', 'e9260001-0000-4000-8000-000000000001');
insert into public.negocio_medio_pago_directo (negocio_id, activo, nequi) values ('b9260001-0000-4000-8000-00000000000a', true, '3001112233')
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

update public.negocio set pago_completo_en_app = false, sena_pct = 20, sena_minimo = 10000, sena_maximo = 50000, sena_monto_fijo = null
 where id = 'b9260001-0000-4000-8000-00000000000a';

-- El cliente crea dos reservas y transfiere el TOTAL (30.000) en ambas; el dueño verifica los pagos.
set local role authenticated;
select pg_temp.como('a9260001-0000-4000-8000-000000000003');
do $$
declare r public.reserva; v_pago uuid; i int;
begin
  for i in 1..2 loop
    r := public.crear_reserva_autorizada('c9260001-0000-4000-8000-000000000001', array['e9260001-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 3)::text || ' ' || (9 + i)::text || ':00:00-05')::timestamptz, 'a9260001-0000-4000-8000-000000000002', 'r226-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    perform public.aceptar_politica_reserva(r.id);
    perform pg_temp.subir_comprobante(r.negocio_id::text || '/' || r.id::text || '/comprobante.png');
    v_pago := public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.png', repeat(to_hex(i + 8), 64));
    perform set_config('app.p' || i, v_pago::text, true);
  end loop;
end $$;
select pg_temp.como('a9260001-0000-4000-8000-000000000001');
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
reset role;

-- La cita 1 ocurrió hace 19 meses (vencida); la 2 sigue en el futuro (en retención).
update public.reserva set hora_inicio = now() - interval '19 months', hora_fin = now() - interval '19 months' + interval '30 minutes'
 where id = current_setting('app.r1')::uuid;

-- 1) La lista de purga trae solo el comprobante de la cita vencida.
insert into t_r select 1, count(*) = 1 and bool_and(pago_id = current_setting('app.p1')::uuid), 'lista: ' || count(*)
  from public.pago_directo_comprobantes_a_purgar_srv(100) where pago_id in (current_setting('app.p1')::uuid, current_setting('app.p2')::uuid);

-- 2) Marcar la vencida: borra la ruta, conserva la huella y deja fecha.
select public.pago_directo_marcar_comprobante_eliminado_srv(current_setting('app.p1')::uuid);
insert into t_r select 2, comprobante_url is null and comprobante_eliminado_at is not null and comprobante_hash ~ '^[0-9a-f]{64}$' and estado = 'VERIFICADO',
  'marcado: ' || coalesce(comprobante_url, 'null') from public.pago_reserva where id = current_setting('app.p1')::uuid;

-- 3) Una cita dentro del plazo no se puede marcar.
do $$
declare v_msg text;
begin
  begin perform public.pago_directo_marcar_comprobante_eliminado_srv(current_setting('app.p2')::uuid);
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (3, coalesce(v_msg, '') = 'COMPROBANTE_AUN_EN_RETENCION', coalesce(v_msg, 'marcó un comprobante en retención'));
end $$;

-- 4) Queda auditoría y es idempotente.
select public.pago_directo_marcar_comprobante_eliminado_srv(current_setting('app.p1')::uuid);
insert into t_r select 4, count(*) = 1, 'auditoría: ' || count(*) from public.evento_auditoria
 where entidad_id = current_setting('app.p1')::uuid and accion = 'COMPROBANTE_ELIMINADO_POR_RETENCION';

-- 5) Solo service_role ejecuta las funciones.
insert into t_r select 5,
  not has_function_privilege('authenticated', 'public.pago_directo_comprobantes_a_purgar_srv(integer)', 'execute')
  and not has_function_privilege('anon', 'public.pago_directo_comprobantes_a_purgar_srv(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.pago_directo_marcar_comprobante_eliminado_srv(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.pago_directo_marcar_comprobante_eliminado_srv(uuid)', 'execute'), 'permisos';

select n, ok, detalle from t_r order by n;
do $$ begin
  if exists (select 1 from t_r where not ok) or (select count(*) from t_r) <> 5 then raise exception 'PRUEBA_226_FALLIDA'; end if;
end $$;
rollback;
