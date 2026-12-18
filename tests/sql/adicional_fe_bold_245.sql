-- Pruebas de 245: cobro del adicional de facturación electrónica con Bold. Dentro de una transacción con ROLLBACK (correr_245.sh).
grant select, insert, update, delete on all tables in schema public to service_role;
create temp table _f (k text primary key, v uuid);
grant select on _f to authenticated;
insert into _f values ('dueno', gen_random_uuid()), ('otro', gen_random_uuid()), ('neg', gen_random_uuid()), ('neg2', gen_random_uuid());
create or replace function pg_temp.f(text) returns uuid language sql as $$ select v from _f where k = $1 $$;
create or replace function pg_temp.como(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', coalesce(p::text, ''), true); $$;
create or replace function pg_temp.sistema() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true); $$;
create or replace function pg_temp.err(sql text, esperado text) returns void language plpgsql as $$
begin execute sql; raise exception 'FALLA 245: no falló (%)', esperado;
exception when others then if sqlerrm not like '%' || esperado || '%' then raise exception 'FALLA 245: % (esperado %)', sqlerrm, esperado; end if; end $$;

do $$
declare d uuid := pg_temp.f('dueno'); o uuid := pg_temp.f('otro'); n uuid := pg_temp.f('neg'); n2 uuid := pg_temp.f('neg2'); u uuid;
begin
  foreach u in array array[d, o] loop
    insert into auth.users (id, email, aud, role) values (u, 'b245-' || u || '@t.l', 'authenticated', 'authenticated');
    insert into public.perfil (id, nombre) values (u, 'B245') on conflict (id) do nothing;
  end loop;
  insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo) values
    (n, d, 'Barbería B245', 'b245-' || left(n::text, 8), 'Cali', 'CO'), (n2, o, 'Otra B245', 'b245b-' || left(n2::text, 8), 'Cali', 'CO');
  update public.negocio set estado = 'ACTIVO' where id in (n, n2);
  update public.feature_flag set activo = true where clave = 'pagos_bold';
end $$;
grant select on all tables in schema public to authenticated;

-- 1. Solicitud: solo el dueño; el monto sale de addon_precio (109.900), nunca del cliente.
select pg_temp.como(pg_temp.f('otro'));
select pg_temp.err(format('select public.bold_solicitar_pago_fe_adicional(%L)', pg_temp.f('neg')), 'NO_AUTORIZADO');
select pg_temp.como(pg_temp.f('dueno'));
create temp table _p as select (public.bold_solicitar_pago_fe_adicional(pg_temp.f('neg'))).id as id;
grant select on _p to service_role, authenticated;
do $$ declare p public.pago; a public.fe_adicional; begin
  select * into p from public.pago where id = (select id from _p);
  if p.monto <> 109900 or p.pasarela <> 'BOLD' or p.metadata->>'concepto' <> 'FE_ADICIONAL' then raise exception 'FALLA 245: cobro mal formado %', row_to_json(p); end if;
  select * into a from public.fe_adicional where negocio_id = pg_temp.f('neg');
  if a.estado <> 'PENDIENTE_PAGO' then raise exception 'FALLA 245: pedir el cobro no debe activar (estado %)', a.estado; end if;
  raise notice 'OK 245: cobro $109.900 por Bold, adicional en PENDIENTE_PAGO';
end $$;

-- 2. Idempotente: pedirlo de nuevo devuelve el mismo cobro.
do $$ declare p2 uuid; begin
  select (public.bold_solicitar_pago_fe_adicional(pg_temp.f('neg'))).id into p2;
  if p2 <> (select id from _p) then raise exception 'FALLA 245: se creó un segundo cobro'; end if;
  if (select count(*) from public.pago where negocio_id = pg_temp.f('neg') and metadata->>'concepto' = 'FE_ADICIONAL') <> 1 then raise exception 'FALLA 245: cobros duplicados'; end if;
  raise notice 'OK 245: solicitud idempotente';
end $$;

-- 3. Solo el servidor (service_role) aplica el resultado; ni el dueño puede aprobarse a sí mismo.
select pg_temp.err(format('select public.aplicar_evento_pago(%L, %L, %L, %L)', (select id from _p), 'TX1', 'APROBADO', '{}'), 'permission denied');
select pg_temp.sistema();
-- monto distinto: a revisión, no activa.
do $$ declare r jsonb; begin
  r := public.aplicar_evento_pago((select id from _p), 'TXBAD1', 'APROBADO', '{"transaction_amount": 50000}');
  if (r->>'motivo') <> 'MONTO_NO_COINCIDE' then raise exception 'FALLA 245: aceptó monto incorrecto %', r; end if;
  if (select estado from public.fe_adicional where negocio_id = pg_temp.f('neg')) <> 'PENDIENTE_PAGO' then raise exception 'FALLA 245: se activó con monto incorrecto'; end if;
  raise notice 'OK 245: monto incorrecto no activa';
end $$;
-- aprobado correcto: activa un mes.
do $$ declare r jsonb; a public.fe_adicional; begin
  r := public.aplicar_evento_pago((select id from _p), 'TXOK1', 'APROBADO', '{"transaction_amount": 109900}');
  select * into a from public.fe_adicional where negocio_id = pg_temp.f('neg');
  if (r->>'procesado') <> 'true' or a.estado <> 'ACTIVO' or a.activo_hasta < now() + interval '27 days' then raise exception 'FALLA 245: no activó %/%', r, a.estado; end if;
  raise notice 'OK 245: pago verificado activa el adicional';
end $$;
-- reenviar el mismo evento: no suma otro mes.
do $$ declare antes timestamptz; r jsonb; begin
  select activo_hasta into antes from public.fe_adicional where negocio_id = pg_temp.f('neg');
  r := public.aplicar_evento_pago((select id from _p), 'TXOK1', 'APROBADO', '{"transaction_amount": 109900}');
  if (select activo_hasta from public.fe_adicional where negocio_id = pg_temp.f('neg')) <> antes then raise exception 'FALLA 245: el mismo pago extendió dos veces'; end if;
  if (select count(*) from public.fe_adicional_pago where negocio_id = pg_temp.f('neg')) <> 1 then raise exception 'FALLA 245: referencia duplicada'; end if;
  raise notice 'OK 245: sin doble acreditación';
end $$;

-- 4. Un cobro rechazado/cerrado que Bold aprueba tarde no activa (a revisión).
select pg_temp.como(pg_temp.f('otro'));
create temp table _q as select (public.bold_solicitar_pago_fe_adicional(pg_temp.f('neg2'))).id as id;
grant select on _q to service_role;
select pg_temp.sistema();
do $$ declare r jsonb; begin
  perform public.aplicar_evento_pago((select id from _q), 'TXREJ', 'RECHAZADO', '{}');
  r := public.aplicar_evento_pago((select id from _q), 'TXLATE', 'APROBADO', '{"transaction_amount": 109900}');
  if (r->>'procesado') = 'true' then raise exception 'FALLA 245: un cobro cerrado activó el servicio %', r; end if;
  if (select estado from public.fe_adicional where negocio_id = pg_temp.f('neg2')) = 'ACTIVO' then raise exception 'FALLA 245: activo con pago tardío'; end if;
  raise notice 'OK 245: pago tardío de cobro cerrado → revisión, sin activar';
end $$;

-- 5. Un cobro FE_ADICIONAL no bloquea el pago del plan.
select pg_temp.como(pg_temp.f('otro'));
create temp table _r as select (public.bold_solicitar_pago_fe_adicional(pg_temp.f('neg2'))).id as id;
do $$ declare ok boolean; begin
  begin perform public.bold_solicitar_pago_plan(pg_temp.f('neg2'), 'ESSENTIAL', 'MENSUAL'); ok := true;
  exception when others then ok := sqlerrm not like '%PAGO_SUSCRIPCION_EN_PROCESO%'; end;
  if not ok then raise exception 'FALLA 245: el adicional bloqueó el pago del plan'; end if;
  raise notice 'OK 245: adicional y plan son obligaciones independientes';
end $$;
rollback;
