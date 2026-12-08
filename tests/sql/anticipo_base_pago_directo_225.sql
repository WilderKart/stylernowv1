-- Prueba SQL de la migración 225 (anticipo base fijado al registrar un pago directo).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/anticipo_base_pago_directo_225.sql
-- Servicio de 30.000 con anticipo de 10.000 (mínimo del negocio), SIN «pago completo en la app»; el cliente transfiere el total.
-- Antes de la 225 una cancelación tardía informaba devolver $0; ahora el negocio debe devolver el resto (20.000).
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a9250001-0000-4000-8000-000000000001', 'a225_dueno@t.l', 'authenticated', 'authenticated'),
  ('a9250001-0000-4000-8000-000000000002', 'a225_staff@t.l', 'authenticated', 'authenticated'),
  ('a9250001-0000-4000-8000-000000000003', 'a225_c1@t.l', 'authenticated', 'authenticated'),
  ('a9250001-0000-4000-8000-000000000004', 'a225_c2@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('a9250001-0000-4000-8000-000000000001', 'Dueño'), ('a9250001-0000-4000-8000-000000000002', 'Profesional'),
  ('a9250001-0000-4000-8000-000000000003', 'Cliente Uno'), ('a9250001-0000-4000-8000-000000000004', 'Cliente Dos')
on conflict (id) do update set nombre = excluded.nombre;
insert into public.staff (usuario_id, nombre) values ('a9250001-0000-4000-8000-000000000002', 'Profesional') on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b9250001-0000-4000-8000-00000000000a', 'a9250001-0000-4000-8000-000000000001', 'Neg 225', 'anticipo225-neg-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
  ('b9250001-0000-4000-8000-00000000000a', 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO')
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id = 'b9250001-0000-4000-8000-00000000000a';
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c9250001-0000-4000-8000-000000000001', 'b9250001-0000-4000-8000-00000000000a', 'Sede', 'Calle 1', 'Cali', '{}'::jsonb, true);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, created_at) values
  ('d9250001-0000-4000-8000-000000000001', 'a9250001-0000-4000-8000-000000000002', 'b9250001-0000-4000-8000-00000000000a', 'c9250001-0000-4000-8000-000000000001', 'ACTIVO', true, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select 'd9250001-0000-4000-8000-000000000001', 'c9250001-0000-4000-8000-000000000001', d, '08:00', '20:00' from generate_series(0, 6) d;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e9250001-0000-4000-8000-000000000001', 'b9250001-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('a9250001-0000-4000-8000-000000000002', 'e9250001-0000-4000-8000-000000000001');
insert into public.negocio_medio_pago_directo (negocio_id, activo, nequi) values ('b9250001-0000-4000-8000-00000000000a', true, '3001112233')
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
 where id = 'b9250001-0000-4000-8000-00000000000a';

-- El cliente crea dos reservas y transfiere el TOTAL (30.000) en ambas; el dueño verifica los pagos.
set local role authenticated;
select pg_temp.como('a9250001-0000-4000-8000-000000000003');
do $$
declare r public.reserva; v_pago uuid; i int;
begin
  for i in 1..2 loop
    r := public.crear_reserva_autorizada('c9250001-0000-4000-8000-000000000001', array['e9250001-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 3)::text || ' ' || (9 + i)::text || ':00:00-05')::timestamptz, 'a9250001-0000-4000-8000-000000000002', 'a225-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    perform public.aceptar_politica_reserva(r.id);
    perform pg_temp.subir_comprobante(r.negocio_id::text || '/' || r.id::text || '/comprobante.png');
    v_pago := public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.png', repeat(to_hex(i + 4), 64));
    perform set_config('app.p' || i, v_pago::text, true);
  end loop;
end $$;
select pg_temp.como('a9250001-0000-4000-8000-000000000001');
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
reset role;

-- 1) El pago directo fijó el anticipo base en el anticipo exigido (10.000), no en lo pagado.
insert into t_r select 1, r.monto_anticipo_base = 10000 and r.monto_sena = 10000 and r.monto_total = 30000,
  'anticipo base ' || coalesce(r.monto_anticipo_base::text, 'null') || ' / sena ' || r.monto_sena || ' / total ' || r.monto_total
  from public.reserva r where r.id = current_setting('app.r1')::uuid;

-- La reserva 1 pasa a empezar en 1 hora (ventana sin reembolso del anticipo).
update public.reserva set hora_inicio = now() + interval '1 hour', hora_fin = now() + interval '90 minutes'
 where id = current_setting('app.r1')::uuid;

-- 2) Cancelación tardía del cliente: el negocio debe devolver el resto del servicio (20.000), no $0.
set local role authenticated;
select pg_temp.como('a9250001-0000-4000-8000-000000000003');
do $$
declare j jsonb;
begin
  j := public.cancelar_reserva(current_setting('app.r1')::uuid, 'prueba 225 tardía');
  insert into t_r values (2, (j ->> 'devolver_directo')::numeric = 20000, 'tardía: ' || j::text);
  -- 3) Cancelación con más de 24 h: el negocio devuelve todo (30.000).
  j := public.cancelar_reserva(current_setting('app.r2')::uuid, 'prueba 225 a tiempo');
  insert into t_r values (3, (j ->> 'devolver_directo')::numeric = 30000, 'a tiempo: ' || j::text);
end $$;
reset role;

-- 4) La función del disparador no es ejecutable por los roles del producto.
insert into t_r select 4, not has_function_privilege('authenticated', 'public._pago_directo_fija_anticipo_base()', 'execute')
  and not has_function_privilege('anon', 'public._pago_directo_fija_anticipo_base()', 'execute'), 'permisos';

select n, ok, detalle from t_r order by n;
do $$ begin
  if exists (select 1 from t_r where not ok) or (select count(*) from t_r) <> 4 then raise exception 'PRUEBA_225_FALLIDA'; end if;
end $$;
rollback;
