-- Prueba SQL de la migración 224 (comprobante validado en el servidor). Solo base local; se revierte al final.
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/comprobante_servidor_224.sql
begin;

insert into auth.users (id, email, aud, role) values
  ('a9240001-0000-4000-8000-000000000001', 'k_dueno@t.l', 'authenticated', 'authenticated'),
  ('a9240001-0000-4000-8000-000000000002', 'k_staff@t.l', 'authenticated', 'authenticated'),
  ('a9240001-0000-4000-8000-000000000003', 'k_c1@t.l', 'authenticated', 'authenticated'),
  ('a9240001-0000-4000-8000-000000000004', 'k_c2@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('a9240001-0000-4000-8000-000000000001', 'Dueño'), ('a9240001-0000-4000-8000-000000000002', 'Profesional'),
  ('a9240001-0000-4000-8000-000000000003', 'Cliente Uno'), ('a9240001-0000-4000-8000-000000000004', 'Cliente Dos')
on conflict (id) do update set nombre = excluded.nombre;
insert into public.staff (usuario_id, nombre) values ('a9240001-0000-4000-8000-000000000002', 'Profesional') on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b9240001-0000-4000-8000-00000000000a', 'a9240001-0000-4000-8000-000000000001', 'Neg Comp', 'comp-neg-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
  ('b9240001-0000-4000-8000-00000000000a', 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO')
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id = 'b9240001-0000-4000-8000-00000000000a';
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c9240001-0000-4000-8000-000000000001', 'b9240001-0000-4000-8000-00000000000a', 'Sede', 'Calle 1', 'Cali', '{}'::jsonb, true);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, created_at) values
  ('d9240001-0000-4000-8000-000000000001', 'a9240001-0000-4000-8000-000000000002', 'b9240001-0000-4000-8000-00000000000a', 'c9240001-0000-4000-8000-000000000001', 'ACTIVO', true, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select 'd9240001-0000-4000-8000-000000000001', 'c9240001-0000-4000-8000-000000000001', d, '08:00', '20:00' from generate_series(0, 6) d;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e9240001-0000-4000-8000-000000000001', 'b9240001-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('a9240001-0000-4000-8000-000000000002', 'e9240001-0000-4000-8000-000000000001');
insert into public.negocio_medio_pago_directo (negocio_id, activo, nequi) values ('b9240001-0000-4000-8000-00000000000a', true, '3001112233')
on conflict (negocio_id) do update set activo = true;

create temp table t_r (n int, ok boolean, detalle text);
grant all on t_r to authenticated, anon, service_role;
create or replace function pg_temp.como(p_uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.como(text) to authenticated;

set local role authenticated;
select pg_temp.como('a9240001-0000-4000-8000-000000000003');
do $$
declare r public.reserva;
begin
  r := public.crear_reserva_autorizada('c9240001-0000-4000-8000-000000000001', array['e9240001-0000-4000-8000-000000000001']::uuid[],
         ((current_date + 2)::text || ' 10:00:00-05')::timestamptz, 'a9240001-0000-4000-8000-000000000002', 'comp-1', true);
  perform set_config('app.r1', r.id::text, true);
  perform public.aceptar_politica_reserva(r.id);
end $$;
reset role;

-- Archivos de prueba: uno del cliente 1 y otro subido por el cliente 2 en la misma carpeta.
insert into storage.objects (bucket_id, name, owner_id) values
  ('pagos-directos', 'b9240001-0000-4000-8000-00000000000a/' || current_setting('app.r1') || '/aaaaaaaaaaaa-propio.png', 'a9240001-0000-4000-8000-000000000003'),
  ('pagos-directos', 'b9240001-0000-4000-8000-00000000000a/' || current_setting('app.r1') || '/bbbbbbbbbbbb-ajeno.png', 'a9240001-0000-4000-8000-000000000004');

set local role authenticated;
select pg_temp.como('a9240001-0000-4000-8000-000000000003');
do $$
declare v_msg text; v_id uuid; v_base text := 'b9240001-0000-4000-8000-00000000000a/' || current_setting('app.r1') || '/';
begin
  -- 1) Un archivo que no existe en Storage se rechaza.
  begin perform public.registrar_pago_directo_reserva(current_setting('app.r1')::uuid, 30000, v_base || 'cccccccccccc-inventado.png', repeat('c', 64));
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (1, coalesce(v_msg, '') like '%COMPROBANTE_NO_ENCONTRADO%', coalesce(v_msg, 'aceptó un archivo inexistente'));

  -- 2) Un archivo subido por otra persona se rechaza.
  v_msg := null;
  begin perform public.registrar_pago_directo_reserva(current_setting('app.r1')::uuid, 30000, v_base || 'bbbbbbbbbbbb-ajeno.png', repeat('b', 64));
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (2, coalesce(v_msg, '') like '%COMPROBANTE_NO_ENCONTRADO%', coalesce(v_msg, 'aceptó un archivo ajeno'));

  -- 3) El archivo propio se acepta.
  v_id := public.registrar_pago_directo_reserva(current_setting('app.r1')::uuid, 30000, v_base || 'aaaaaaaaaaaa-propio.png', repeat('a', 64));
  perform set_config('app.p1', v_id::text, true);
  insert into t_r values (3, v_id is not null, 'archivo propio aceptado');

  -- 4) El cliente no puede marcar su comprobante como verificado por el servidor.
  v_msg := null;
  begin perform public.pago_directo_marcar_comprobante_srv(v_id, repeat('a', 64));
  exception when others then v_msg := sqlerrm; end;
  insert into t_r values (4, coalesce(v_msg, '') like '%permission denied%', coalesce(v_msg, 'el cliente marcó su propio comprobante'));
end $$;
reset role;

-- 5) Recién registrado queda SIN marca del servidor.
insert into t_r select 5, comprobante_verificado_at is null, 'sin marca al registrar' from public.pago_reserva where id = current_setting('app.p1')::uuid;

-- 6) La cuenta de servicio no marca si el hash no coincide…
set local role service_role;
insert into t_r select 6, public.pago_directo_marcar_comprobante_srv(current_setting('app.p1')::uuid, repeat('f', 64)) = false, 'hash distinto no marca';
-- 7) …y sí con el hash correcto; repetir es inocuo.
insert into t_r select 7, public.pago_directo_marcar_comprobante_srv(current_setting('app.p1')::uuid, repeat('a', 64))
  and public.pago_directo_marcar_comprobante_srv(current_setting('app.p1')::uuid, repeat('a', 64)), 'hash correcto marca';
reset role;
insert into t_r select 8, comprobante_verificado_at is not null, 'marca guardada' from public.pago_reserva where id = current_setting('app.p1')::uuid;

-- 9) anon no ejecuta la función de marca.
insert into t_r select 9, not has_function_privilege('anon', 'public.pago_directo_marcar_comprobante_srv(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.pago_directo_marcar_comprobante_srv(uuid,text)', 'execute'), 'permisos';

select n, ok, detalle from t_r order by n;
do $$ begin
  if exists (select 1 from t_r where not ok) or (select count(*) from t_r) <> 9 then raise exception 'PRUEBA_224_FALLIDA'; end if;
end $$;
rollback;
