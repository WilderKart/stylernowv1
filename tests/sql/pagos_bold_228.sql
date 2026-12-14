-- Pruebas de la migración 228 (Bold API Link de Pagos). Base LOCAL, todo con ROLLBACK:
--   docker exec -i supabase_db_stylernow psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < tests/sql/pagos_bold_228.sql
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
declare d uuid := pg_temp.f('dueno'); o uuid := pg_temp.f('otro'); n uuid := pg_temp.f('neg'); p public.pago; p2 public.pago; r jsonb; e text; b public.pago_bold;
begin
  perform pg_temp.ok(public.bold_habilitado(), 'B1 · la bandera pagos_bold está activa por defecto');
  update public.feature_flag set activo = false where clave = 'pagos_bold';
  begin perform pg_temp.como(d); perform public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL'); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'BOLD_NO_DISPONIBLE', 'B1 · bandera apagada: no se crean cobros Bold');
  update public.feature_flag set activo = true where clave = 'pagos_bold';

  begin perform pg_temp.como(o); perform public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL'); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'NO_AUTORIZADO', 'B2 · otro dueño no puede cobrar a este negocio');
  begin perform pg_temp.como(null); perform public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL'); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'NO_AUTORIZADO', 'B2 · sin sesión no puede cobrar');

  perform pg_temp.como(d);
  p := public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL');
  perform pg_temp.ok(p.pasarela = 'BOLD' and p.estado = 'PENDIENTE' and p.monto = 139900 and p.entorno is null, 'B3 · cobro Bold pendiente con precio del servidor y entorno sin fijar');
  p2 := public.bold_solicitar_pago_plan(n, 'STUDIO', 'MENSUAL');
  perform pg_temp.ok(p2.id = p.id, 'B3 · repetir la solicitud reutiliza el mismo cobro');
  begin perform public.bold_solicitar_pago_plan(n, 'ESSENTIAL', 'MENSUAL'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'PAGO_SUSCRIPCION_EN_PROCESO', 'B3 · otro plan con un cobro abierto se bloquea');
  insert into _f values ('pago_bold', p.id);
  perform pg_temp.sistema();

  begin perform public.bold_registrar_enlace(p.id, 'LNK_AAAA1111', 'https://checkout.bold.co/payment/LNK_AAAA1111', 'SNREF1', null, 'ACTIVE', null); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'AMBIENTE_NO_VERIFICADO', 'B4 · sin ambiente verificado no se registra el enlace');
  begin perform public.bold_registrar_enlace(p.id, 'LNK_AAAA1111', 'https://evil.example/x', 'SNREF1', true, 'ACTIVE', null); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e <> 'sin error', 'B4 · una URL que no es checkout.bold.co se rechaza');
  b := public.bold_registrar_enlace(p.id, 'LNK_AAAA1111', 'https://checkout.bold.co/payment/LNK_AAAA1111', 'SNREF1', true, 'ACTIVE', now() + interval '1 day');
  perform pg_temp.ok((select entorno from public.pago where id = p.id) = 'SANDBOX' and b.is_sandbox, 'B4 · el ambiente del cobro queda fijado en SANDBOX');
  perform pg_temp.ok((select id from public.bold_registrar_enlace(p.id, 'LNK_AAAA1111', 'https://checkout.bold.co/payment/LNK_AAAA1111', 'SNREF1', true, 'ACTIVE', null)) = b.id, 'B4 · registrar el mismo enlace es idempotente');
  begin perform public.bold_registrar_enlace(p.id, 'LNK_BBBB2222', 'https://checkout.bold.co/payment/LNK_BBBB2222', 'SNREF2', true, 'ACTIVE', null); e := 'sin error';
  exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'PAGO_YA_TIENE_ENLACE', 'B4 · un cobro no puede tener un segundo enlace');
  begin update public.pago_bold set monto = 1 where id = b.id; e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'PAGO_BOLD_CAMPO_INMUTABLE', 'B4 · el monto del enlace es inmutable');
  begin update public.pago_bold set is_sandbox = false where id = b.id; e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'PAGO_BOLD_CAMPO_INMUTABLE', 'B4 · el ambiente del enlace es inmutable');
  execute 'set local role service_role'; begin update public.pago set entorno = 'PRODUCCION' where id = p.id; e := 'sin error'; exception when others then e := sqlerrm; end; execute 'reset role';
  perform pg_temp.ok(e = 'PAGO_CAMPO_INMUTABLE', 'B4 · el entorno del cobro no se puede cambiar a PRODUCCION');
  perform public.bold_actualizar_enlace(p.id, 'PROCESSING', 'PSE', 'BTX-1', 'MERCH-1');
  perform public.bold_actualizar_enlace(p.id, 'ACTIVE', null, 'OTRA', null);
  perform pg_temp.ok((select transaction_id from public.pago_bold where pago_id = p.id) = 'BTX-1', 'B4 · el id de transacción no se sobrescribe');

  r := pg_temp.aplicar_b(p.id, 'BTX-1', 'APROBADO');
  perform pg_temp.ok((r->>'procesado')::boolean and (select estado from public.pago where id = p.id) = 'APROBADO', 'B5 · aprobación verificada: cobro aprobado');
  perform pg_temp.ok((select estado = 'ACTIVA' and plan_codigo = 'STUDIO' from public.suscripcion where negocio_id = n), 'B5 · la suscripción queda activa en el plan pagado');
  perform pg_temp.ok((select proveedor from public.pago_intento where pago_id = p.id and id_transaccion = 'BTX-1') = 'BOLD', 'B5 · el intento queda con proveedor BOLD');
  perform pg_temp.aplicar_b(p.id, 'BTX-1', 'APROBADO');
  perform pg_temp.ok((select count(*) from public.evento_auditoria where negocio_id = n and accion = 'PLAN_PAGADO') = 1, 'B5 · aprobación repetida no duplica efectos');
  perform pg_temp.aplicar_b(p.id, 'BTX-1', 'RECHAZADO');
  perform pg_temp.ok((select estado from public.pago where id = p.id) = 'APROBADO', 'B5 · rechazo tardío no degrada un cobro aprobado');
  r := pg_temp.aplicar_b(p.id, 'BTX-9', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION', 'B5 · segundo cobro aprobado queda en revisión');

  perform pg_temp.ok(public.bold_comercio_conocido(true) = 'MERCH-1' and public.bold_comercio_conocido(false) is null, 'B5 · el comercio esperado de cada ambiente sale de la primera transacción aprobada');
  perform pg_temp.ok(exists (select 1 from public.libro_movimiento where pago_id = p.id)
      and not exists (select 1 from public.libro_movimiento where pago_id = p.id and (sentido <> 'INFORMATIVO' or estado = 'CONFIRMADO')), 'B6 · el libro de un cobro de prueba es informativo (no suma ingreso)');
  perform pg_temp.ok(not exists (select 1 from public.documento_fiscal where pago_id = p.id), 'B6 · Bold no genera documento fiscal (clasificación pendiente del contador)');
end $$;

select pg_temp.como(pg_temp.f('dueno'));
set local role authenticated;
do $$
declare e text; v_pago uuid := pg_temp.f('pago_bold');
begin
  begin perform public.bold_registrar_enlace(v_pago, 'LNK_X', 'https://checkout.bold.co/x', 'X', true, 'ACTIVE', null); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede registrar enlaces');
  begin perform public.bold_aplicar_evento(v_pago, 'T', 'APROBADO', '{}'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede aplicar eventos de pago');
  begin perform public.bold_comercio_conocido(true); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede leer el comercio esperado');
  begin perform public.bold_actualizar_enlace(v_pago, 'PAID'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede actualizar el enlace');
  begin insert into public.pago_bold (pago_id, negocio_id, payment_link, checkout_url, referencia, monto, is_sandbox) values (v_pago, pg_temp.f('neg'), 'LNK_Z1', 'https://checkout.bold.co/z', 'Z', 1, true); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede insertar en pago_bold');
  begin update public.pago_bold set estado_enlace = 'PAID'; e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · authenticated no puede actualizar pago_bold');
  perform pg_temp.ok((select count(*) from public.pago_bold) = 1, 'B7 · el dueño ve el enlace de su negocio');
end $$;
reset role;
select pg_temp.como(pg_temp.f('otro'));
set local role authenticated;
do $$ begin perform pg_temp.ok((select count(*) from public.pago_bold) = 0, 'B7 · otro negocio no ve enlaces ajenos (RLS)'); end $$;
reset role;
set local role anon;
do $$
declare e text;
begin
  begin perform public.bold_solicitar_pago_plan(pg_temp.f('neg'), 'STUDIO', 'MENSUAL'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · anon no puede solicitar cobros Bold');
  begin perform count(*) from public.pago_bold; e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e like '%permission denied%', 'B7 · anon no lee pago_bold');
end $$;
reset role;

do $$
declare d uuid := pg_temp.f('dueno'); n2 uuid := pg_temp.f('neg2'); o uuid := pg_temp.f('otro'); su uuid := pg_temp.f('super'); p public.pago; r jsonb; e text; v jsonb; mp uuid;
begin
  perform pg_temp.sistema();
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata, entorno, id_transaccion_pasarela, procesado_at)
  values (n2, 'SUSCRIPCION', 69900, 'APROBADO', 'MERCADOPAGO', '{"concepto":"PLAN","plan_codigo_nuevo":"ESSENTIAL","ciclo":"MENSUAL"}', 'PRODUCCION', 'REAL-1', now());
  perform pg_temp.como(o);
  p := public.bold_solicitar_pago_plan(n2, 'STUDIO', 'MENSUAL');
  perform pg_temp.enlace(p.id, 'LNK_SIM00001', true);
  r := pg_temp.aplicar_b(p.id, 'BTX-SIM', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'SIMULADO_EN_NEGOCIO_CON_COBROS_REALES' and not (r->>'procesado')::boolean, 'B8 · un pago simulado no activa a un negocio con cobros reales');
  perform pg_temp.ok((select estado from public.pago where id = p.id) = 'PENDIENTE' and (select count(*) from public.pago_revision where pago_id = p.id) = 1, 'B8 · queda pendiente y en revisión');

  perform pg_temp.sistema();
  update public.pago set estado = 'RECHAZADO' where id = p.id;
  mp := pg_temp.cobro(n2, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  perform pg_temp.como(o);
  begin perform public.bold_solicitar_pago_plan(n2, 'STUDIO', 'MENSUAL'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'PAGO_EN_PROCESO_OTRO_PROVEEDOR', 'B8 · con un cobro de Mercado Pago abierto no se abre uno de Bold');
  perform pg_temp.sistema();
  update public.pago set estado = 'RECHAZADO' where id = mp;

  perform pg_temp.como(o);
  p := public.bold_solicitar_pago_plan(n2, 'STUDIO', 'ANUAL');
  perform pg_temp.sistema();
  update public.pago set created_at = now() - interval '2 hours' where id = p.id;
  r := to_jsonb(public.bold_cerrar_sin_enlace(30));
  perform pg_temp.ok(r::text = '1' and (select estado from public.pago where id = p.id) = 'RECHAZADO', 'B8 · el cobro sin enlace se cierra solo');
  perform pg_temp.ok(public.bold_cerrar_sin_enlace(30) = 0, 'B8 · cerrar huérfanos es idempotente');

  perform pg_temp.como(d);
  begin perform public.pagos_plataforma_admin_listar(); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'NO_AUTORIZADO', 'B8 · la consola exige SuperSU');
  perform pg_temp.como(su);
  v := public.pagos_plataforma_admin_listar('BOLD', null, 'PRUEBA');
  perform pg_temp.ok((v->>'total')::int >= 1 and not exists (select 1 from jsonb_array_elements(v->'filas') f where f->>'proveedor' <> 'BOLD' or f->>'ambiente' <> 'PRUEBA'), 'B8 · filtros proveedor y ambiente');
  v := public.pagos_plataforma_admin_listar('MERCADOPAGO', null, 'PRODUCCION');
  perform pg_temp.ok((v->>'total')::int >= 1 and not exists (select 1 from jsonb_array_elements(v->'filas') f where f->>'proveedor' <> 'MERCADOPAGO'), 'B8 · la consola también muestra Mercado Pago');
  begin perform public.pagos_plataforma_admin_listar('PAYPAL'); e := 'sin error'; exception when others then e := sqlerrm; end;
  perform pg_temp.ok(e = 'FILTRO_INVALIDO', 'B8 · filtro inválido se rechaza');
  perform pg_temp.sistema();

  perform pg_temp.aplicar(mp, 'MP-777', 'APROBADO');
  perform pg_temp.ok((select proveedor from public.pago_intento where pago_id = mp and id_transaccion = 'MP-777') = 'MERCADOPAGO', 'B9 · regresión: un cobro de Mercado Pago conserva proveedor MERCADOPAGO');
end $$;
rollback;
