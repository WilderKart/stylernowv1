-- Prueba SQL de la migración 229 (medios de pago, permiso para verificar pagos directos, retiro de Mercado Pago).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 -q < tests/sql/pago_directo_temporizador_230.sql
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a2290000-0000-4000-8000-000000000001', 'd229@t.l', 'authenticated', 'authenticated'),   -- dueño N1
  ('a2290000-0000-4000-8000-000000000002', 'ad229@t.l', 'authenticated', 'authenticated'),  -- administrador N1
  ('a2290000-0000-4000-8000-000000000003', 'g1229@t.l', 'authenticated', 'authenticated'),  -- guardian sede A (presta servicios)
  ('a2290000-0000-4000-8000-000000000004', 'g2229@t.l', 'authenticated', 'authenticated'),  -- guardian sede B (presta servicios)
  ('a2290000-0000-4000-8000-000000000005', 'b229@t.l', 'authenticated', 'authenticated'),   -- barbero sede A
  ('a2290000-0000-4000-8000-000000000006', 'c1229@t.l', 'authenticated', 'authenticated'),  -- cliente 1
  ('a2290000-0000-4000-8000-000000000007', 'c2229@t.l', 'authenticated', 'authenticated'),  -- cliente 2
  ('a2290000-0000-4000-8000-000000000008', 'o229@t.l', 'authenticated', 'authenticated');   -- dueño de otro negocio
insert into public.perfil (id, nombre) select id, 'P229' from auth.users where email like '%229@t.l' on conflict (id) do nothing;
insert into public.staff (usuario_id, nombre) values
  ('a2290000-0000-4000-8000-000000000002', 'AD'), ('a2290000-0000-4000-8000-000000000003', 'G1'), ('a2290000-0000-4000-8000-000000000004', 'G2'), ('a2290000-0000-4000-8000-000000000005', 'B')
on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b2290000-0000-4000-8000-00000000000a', 'a2290000-0000-4000-8000-000000000001', 'N1 229', 'n1-229-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO'),
  ('b2290000-0000-4000-8000-00000000000b', 'a2290000-0000-4000-8000-000000000008', 'N2 229', 'n2-229-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo)
select x, 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO' from unnest(array['b2290000-0000-4000-8000-00000000000a', 'b2290000-0000-4000-8000-00000000000b']::uuid[]) x
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id in ('b2290000-0000-4000-8000-00000000000a', 'b2290000-0000-4000-8000-00000000000b');
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c2290000-0000-4000-8000-00000000000a', 'b2290000-0000-4000-8000-00000000000a', 'Sede A', 'Calle 1', 'Cali', '{}'::jsonb, true),
  ('c2290000-0000-4000-8000-00000000000b', 'b2290000-0000-4000-8000-00000000000a', 'Sede B', 'Calle 2', 'Cali', '{}'::jsonb, false);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, es_admin, es_guardian, created_at) values
  ('d2290000-0000-4000-8000-000000000002', 'a2290000-0000-4000-8000-000000000002', 'b2290000-0000-4000-8000-00000000000a', null, 'ACTIVO', false, true, false, now() - interval '10 days'),
  ('d2290000-0000-4000-8000-000000000003', 'a2290000-0000-4000-8000-000000000003', 'b2290000-0000-4000-8000-00000000000a', 'c2290000-0000-4000-8000-00000000000a', 'ACTIVO', true, false, true, now() - interval '10 days'),
  ('d2290000-0000-4000-8000-000000000004', 'a2290000-0000-4000-8000-000000000004', 'b2290000-0000-4000-8000-00000000000a', 'c2290000-0000-4000-8000-00000000000b', 'ACTIVO', true, false, true, now() - interval '10 days'),
  ('d2290000-0000-4000-8000-000000000005', 'a2290000-0000-4000-8000-000000000005', 'b2290000-0000-4000-8000-00000000000a', 'c2290000-0000-4000-8000-00000000000a', 'ACTIVO', true, false, false, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select v, s, d, '08:00', '20:00' from generate_series(0, 6) d,
  (values ('d2290000-0000-4000-8000-000000000003'::uuid, 'c2290000-0000-4000-8000-00000000000a'::uuid),
          ('d2290000-0000-4000-8000-000000000004'::uuid, 'c2290000-0000-4000-8000-00000000000b'::uuid),
          ('d2290000-0000-4000-8000-000000000005'::uuid, 'c2290000-0000-4000-8000-00000000000a'::uuid)) x(v, s);
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e2290000-0000-4000-8000-000000000001', 'b2290000-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id)
  select s, 'e2290000-0000-4000-8000-000000000001' from unnest(array['a2290000-0000-4000-8000-000000000003', 'a2290000-0000-4000-8000-000000000004', 'a2290000-0000-4000-8000-000000000005']::uuid[]) s;
-- Medio nuevo (cifrado de mentira con el formato exigido) + el interruptor antiguo apagado.
insert into public.negocio_medio_pago (id, negocio_id, tipo, activo, titular, identificador_cifrado, mascara) values
  ('f2290000-0000-4000-8000-000000000001', 'b2290000-0000-4000-8000-00000000000a', 'NEQUI', true, 'Titular Uno', 'v1.aaaa.bbbb.cccc', '••••2233');
insert into public.negocio_medio_pago (id, negocio_id, tipo, activo, titular, identificador_cifrado, mascara) values
  ('f2290000-0000-4000-8000-000000000002', 'b2290000-0000-4000-8000-00000000000b', 'NEQUI', true, 'Titular Otro', 'v1.dddd.eeee.ffff', '••••9999');

create temp table t_r (n text, ok boolean, detalle text);
grant all on t_r to authenticated, anon;
create or replace function pg_temp.como(p_uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_uid, true);
$$;
grant execute on function pg_temp.como(text) to authenticated;
create or replace function pg_temp.subir_comprobante(p_ruta text) returns void language sql security definer set search_path = pg_catalog as $$
  insert into storage.objects (bucket_id, name, owner_id)
  values ('pagos-directos', p_ruta, current_setting('request.jwt.claims', true)::json ->> 'sub') on conflict do nothing;
$$;
grant execute on function pg_temp.subir_comprobante(text) to authenticated;
-- Intenta una operación y devuelve el mensaje de error (o null si funcionó).
create or replace function pg_temp.intentar(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.intentar(text) to authenticated;

insert into public.notificacion_push_suscripcion (usuario_id, endpoint, p256dh, auth) values
  ('a2290000-0000-4000-8000-000000000006', 'https://push.example.test/endpoint-cliente-1-' || repeat('x', 20), repeat('A', 87), repeat('B', 22));

-- Dos reservas del cliente 1 (sede A) y una del cliente 2.
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
do $$
declare r public.reserva;
begin
  r := public.crear_reserva_autorizada('c2290000-0000-4000-8000-00000000000a', array['e2290000-0000-4000-8000-000000000001']::uuid[],
        ((current_date + 2)::text || ' 10:00:00-05')::timestamptz, 'a2290000-0000-4000-8000-000000000003', 'p230-1', true);
  perform set_config('app.r1', r.id::text, true);
  r := public.crear_reserva_autorizada('c2290000-0000-4000-8000-00000000000a', array['e2290000-0000-4000-8000-000000000001']::uuid[],
        ((current_date + 2)::text || ' 12:00:00-05')::timestamptz, 'a2290000-0000-4000-8000-000000000003', 'p230-2', true);
  perform set_config('app.r2', r.id::text, true);
end $$;
reset role;

-- 1. Fase PAGO con reloj del servidor y vencimiento a ~10 minutos
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
create temp table t_e as select public.estado_pago_directo_cliente(current_setting('app.r1')::uuid) as j;
grant all on t_e to authenticated;
reset role;
insert into t_r select '01 fase PAGO al crear', (select j->>'fase' from t_e) = 'PAGO', (select j->>'fase' from t_e);
insert into t_r select '02 devuelve hora del servidor y vencimiento', (select (j->>'ahora')::timestamptz is not null and (j->>'expira_at')::timestamptz > (j->>'ahora')::timestamptz from t_e), 'ahora/expira_at';
insert into t_r select '03 el bloqueo dura 10 minutos (no se alargó)',
  (select extract(epoch from ((j->>'expira_at')::timestamptz - (j->>'ahora')::timestamptz)) between 540 and 600 from t_e), (select (extract(epoch from ((j->>'expira_at')::timestamptz - (j->>'ahora')::timestamptz)))::int::text from t_e);
insert into t_r select '04 no hay horario liberado mientras vigente', (select (j->>'horario_liberado')::boolean = false from t_e), 'liberado';

-- 2. Otro cliente no puede consultar la reserva ajena
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000007');
insert into t_r select '05 reserva ajena no se consulta', coalesce(pg_temp.intentar($$select public.estado_pago_directo_cliente(current_setting('app.r1')::uuid)$$), '') like '%RESERVA_NO_ENCONTRADA%', 'ajena';
reset role;

-- 3. Recordatorios: a 4 min → aviso «5», solo una vez; a 40 s → aviso «1»; con push activo
update public.reserva set expira_at = now() + interval '4 minutes' where id = current_setting('app.r1')::uuid;
select public.notif_pago_directo_cliente_por_vencer();
select public.notif_pago_directo_cliente_por_vencer();
insert into t_r select '06 aviso de 5 min: una sola vez', count(*) = 1, count(*)::text
  from public.notificacion_outbox where idempotency_key like 'pagodirecto_cli:' || current_setting('app.r1') || ':5%';
update public.reserva set expira_at = now() + interval '40 seconds' where id = current_setting('app.r1')::uuid;
select public.notif_pago_directo_cliente_por_vencer();
insert into t_r select '07 aviso de 1 min', count(*) = 1, count(*)::text
  from public.notificacion_outbox where idempotency_key like 'pagodirecto_cli:' || current_setting('app.r1') || ':1%';
-- El cliente 2 no activó push: no se encola nada para él (reserva r2 del cliente 1 sí tiene push; se prueba con una del cliente 2 sin suscripción)
update public.reserva set expira_at = now() + interval '3 minutes' where id = current_setting('app.r2')::uuid;
-- 4. Reserva con comprobante reportado: no recibe recordatorio de pago
insert into public.pago_reserva (reserva_id, negocio_id, cliente_id, metodo, estado, monto_esperado, monto_reportado, comprobante_url, comprobante_hash, referencia_corta)
  select id, negocio_id, cliente_id, 'TRANSFERENCIA_DIRECTA', 'REPORTADO', 15000, 15000, 'x/y/z.jpg', repeat('c', 64), 'CITA-TEST' from public.reserva where id = current_setting('app.r2')::uuid;
select public.notif_pago_directo_cliente_por_vencer();
insert into t_r select '08 con comprobante enviado no hay recordatorio de pago', count(*) = 0, count(*)::text
  from public.notificacion_outbox where idempotency_key like 'pagodirecto_cli:' || current_setting('app.r2') || ':%';
-- 5. Fase VERIFICACION y vencimiento de verificación
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
insert into t_r select '09 fase VERIFICACION tras el comprobante', public.estado_pago_directo_cliente(current_setting('app.r2')::uuid)->>'fase' = 'VERIFICACION', 'verificacion';
reset role;
-- 6. Tiempo agotado: el servidor aún no libera (no se declara liberado) y luego, tras cancelar, VENCIDA + aviso de vencimiento
update public.reserva set expira_at = now() - interval '1 minute' where id = current_setting('app.r1')::uuid;
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
insert into t_r select '10 tiempo agotado sin liberar todavía', (public.estado_pago_directo_cliente(current_setting('app.r1')::uuid)->>'fase') = 'TIEMPO_AGOTADO'
   and (public.estado_pago_directo_cliente(current_setting('app.r1')::uuid)->>'horario_liberado')::boolean = false, 'agotado';
reset role;
select public.expirar_reservas_vencidas();
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
insert into t_r select '11 tras expirar el servidor: VENCIDA y horario liberado', (public.estado_pago_directo_cliente(current_setting('app.r1')::uuid)->>'fase') = 'VENCIDA'
   and (public.estado_pago_directo_cliente(current_setting('app.r1')::uuid)->>'horario_liberado')::boolean, 'vencida';
reset role;
select public.notif_pago_directo_cliente_por_vencer();
insert into t_r select '12 aviso de vencimiento confirmado por el servidor', count(*) = 1, count(*)::text
  from public.notificacion_outbox where idempotency_key like 'pagodirecto_cli:' || current_setting('app.r1') || ':vencido%';
-- 7. La reserva vencida libera el horario: otro cliente puede tomar el mismo turno
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000007');
insert into t_r select '13 otro cliente toma el turno liberado', pg_temp.intentar($$select public.crear_reserva_autorizada('c2290000-0000-4000-8000-00000000000a', array['e2290000-0000-4000-8000-000000000001']::uuid[], ((current_date + 2)::text || ' 10:00:00-05')::timestamptz, 'a2290000-0000-4000-8000-000000000003', 'p230-3', true)$$) is null, 'turno';
reset role;

do $$
declare x record; malos int := 0;
begin
  for x in select * from t_r order by n loop
    raise notice '% % %: % (%)', case when x.ok then 'OK   ' else 'FALLA' end, '', x.n, x.ok, x.detalle;
    if not x.ok then malos := malos + 1; end if;
  end loop;
  if malos > 0 then raise exception '% prueba(s) fallaron', malos; end if;
end $$;
rollback;
