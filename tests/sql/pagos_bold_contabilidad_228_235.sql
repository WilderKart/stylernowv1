-- Compatibilidad 228 (Bold) con 230-239 (motor contable). Requiere AMBAS aplicadas. Base LOCAL, todo con ROLLBACK:
--   docker exec -i supabase_db_stylernow psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < tests/sql/pagos_bold_contabilidad_228_235.sql
begin;
-- La base local puede tener documentos de otras corridas (p. ej. las pruebas de integración de pagos): se apartan solo en esta transacción.
set local session_replication_role = replica;
set local session_replication_role = origin;

update public.plan_precio set precio_mensual = 69900, es_desde = false where plan_codigo = 'ESSENTIAL' and pais_codigo = 'CO';
update public.plan_precio set precio_mensual = 139900, es_desde = false where plan_codigo = 'STUDIO' and pais_codigo = 'CO';
grant select, insert, update, delete on all tables in schema public to service_role;

create temp table _f (k text primary key, v uuid);
grant select on _f to authenticated;
insert into _f values ('dueno', gen_random_uuid()), ('otro', gen_random_uuid()), ('staff', gen_random_uuid()), ('super', gen_random_uuid()),
                      ('neg', gen_random_uuid()), ('neg2', gen_random_uuid());
create or replace function pg_temp.f(text) returns uuid language sql as $$ select v from _f where k = $1 $$;
create or replace function pg_temp.como(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', coalesce(p::text, ''), true); $$;
create or replace function pg_temp.sistema() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true); $$;
create or replace function pg_temp.ok(boolean, text) returns void language plpgsql as $$
begin if not coalesce($1, false) then raise exception 'FALLA: %', $2; end if; raise notice 'OK %', $2; end $$;
create or replace function pg_temp.cobro(p_neg uuid, p_monto numeric, p_meta jsonb, p_tipo public.pago_tipo default 'SUSCRIPCION') returns uuid language sql as $$
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata, entorno)
  values (p_neg, p_tipo, p_monto, 'PENDIENTE', 'MERCADOPAGO', p_meta, 'SANDBOX') returning id $$;
create or replace function pg_temp.aplicar(p uuid, tx text, e public.pago_estado) returns jsonb language sql as $$
  select public.aplicar_evento_pago(p, tx, e, jsonb_build_object('payment_type_id', 'credit_card', 'transaction_amount', (select monto from public.pago where id = p), 'live_mode', false)) $$;
create or replace function pg_temp.docs(p uuid) returns int language sql as $$ select count(*)::int from public.documento_fiscal where pago_id = p $$;

do $$
declare d uuid := pg_temp.f('dueno'); o uuid := pg_temp.f('otro'); st uuid := pg_temp.f('staff'); su uuid := pg_temp.f('super'); n uuid := pg_temp.f('neg'); n2 uuid := pg_temp.f('neg2'); u uuid;
begin
  foreach u in array array[d, o, st, su] loop
    insert into auth.users (id, email, aud, role) values (u, 'b228-' || u || '@t.l', 'authenticated', 'authenticated');
    insert into public.perfil (id, nombre) values (u, 'B228') on conflict (id) do nothing;
  end loop;
  update public.perfil set es_supersu = false where es_supersu;
  update public.perfil set es_supersu = true where id = su;
  insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo) values
    (n, d, 'Barbería B228', 'b228-' || left(n::text, 8), 'Cali', 'CO'), (n2, o, 'Otra B228', 'b228b-' || left(n2::text, 8), 'Cali', 'CO');
  insert into public.suscripcion (negocio_id, plan_codigo, estado, pais_codigo, fecha_proximo_cobro)
  select x, 'ESSENTIAL', 'TRIAL', 'CO', now() + interval '1 day' from unnest(array[n, n2]) x where not exists (select 1 from public.suscripcion s where s.negocio_id = x);
  update public.suscripcion set estado = 'TRIAL', plan_codigo = 'ESSENTIAL', ciclo = 'MENSUAL', prueba_inicio = now(), prueba_fin = now() + interval '1 day' where negocio_id in (n, n2);
  update public.negocio set estado = 'ACTIVO', plan_codigo = 'ESSENTIAL' where id in (n, n2);
  update public.facturacion_control set activo_desde = now() - interval '1 minute', pausada = false;
end $$;

create or replace function pg_temp.enlace(p uuid, l text, sandbox boolean default true) returns void language plpgsql as $$
begin
  perform pg_temp.sistema();
  perform public.bold_registrar_enlace(p, l, 'https://checkout.bold.co/payment/' || l, 'SN' || left(p::text, 8), sandbox, 'ACTIVE', now() + interval '1 day');
end $$;
create or replace function pg_temp.aplicar_b(p uuid, tx text, e public.pago_estado) returns jsonb language sql as $$
  select public.bold_aplicar_evento(p, tx, e, jsonb_build_object('transaction_amount', (select monto from public.pago where id = p), 'live_mode', false)) $$;


do $$
declare d uuid := pg_temp.f('dueno'); o uuid := pg_temp.f('otro'); n uuid := pg_temp.f('neg'); n2 uuid := pg_temp.f('neg2'); p1 public.pago; p2 public.pago; r jsonb; ev1 int; ev2 int;
begin
  perform pg_temp.como(d);
  p1 := public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL');
  perform pg_temp.enlace(p1.id, 'LNK_CONT0001', true);   -- PRUEBA
  perform pg_temp.como(o);
  p2 := public.bold_solicitar_pago_plan(n2, 'STUDIO', 'MENSUAL');
  perform pg_temp.enlace(p2.id, 'LNK_CONT0002', false);  -- PRODUCCIÓN
  perform pg_temp.sistema();
  r := public.bold_aplicar_evento(p1.id, 'CT-1', 'APROBADO', jsonb_build_object('transaction_amount', 139900, 'live_mode', false));
  perform pg_temp.ok((r->>'procesado')::boolean, 'K1 · cobro de PRUEBA aprobado');
  r := public.bold_aplicar_evento(p2.id, 'CT-2', 'APROBADO', jsonb_build_object('transaction_amount', 139900, 'live_mode', true));
  perform pg_temp.ok((r->>'procesado')::boolean, 'K1 · cobro REAL aprobado');
  select count(*) into ev1 from public.contab_evento where source_record_id = p1.id::text;
  select count(*) into ev2 from public.contab_evento where source_record_id = p2.id::text;
  perform pg_temp.ok(ev1 = 0, 'K2 · el cobro de prueba de Bold NO entra a contabilidad');
  perform pg_temp.ok(ev2 = 1, 'K2 · el cobro real de Bold entra a contabilidad una sola vez');
  perform public.bold_aplicar_evento(p2.id, 'CT-2', 'APROBADO', jsonb_build_object('transaction_amount', 139900, 'live_mode', true));
  perform pg_temp.ok((select count(*) from public.contab_evento where source_record_id = p2.id::text) = 1, 'K2 · repetir el aprobado no duplica el evento contable');
  perform pg_temp.ok(not exists (select 1 from public.contab_auditoria where accion = 'EVENTO_NO_REGISTRADO' and objeto_id in (p1.id::text, p2.id::text)), 'K3 · sin eventos contables fallidos');
  perform pg_temp.ok(exists (select 1 from public.contab_canal_cobro where pasarela = upper((select pasarela from public.pago where id = p2.id))), 'K4 · el canal contable BOLD coincide con pago.pasarela');
end $$;
rollback;
