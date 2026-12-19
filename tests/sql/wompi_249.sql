-- Pruebas de 249: Wompi único canal en línea del cliente→barbería (anticipo, gift card, membresía). Transacción con ROLLBACK (correr_249.sh). Base LOCAL.
grant select, insert, update, delete on all tables in schema public to service_role;
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000048a1', 'dueno249@t.l', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000048a2', 'dueno2-249@t.l', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000048a3', 'cliente249@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values ('00000000-0000-0000-0000-0000000048a1','D'),('00000000-0000-0000-0000-0000000048a2','D2'),('00000000-0000-0000-0000-0000000048a3','C') on conflict (id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, sena_pct) values
  ('00000000-0000-0000-0000-0000000048b1', '00000000-0000-0000-0000-0000000048a1', 'Con Wompi', 'con-wompi-249', 'Cali', 'CO', 20),
  ('00000000-0000-0000-0000-0000000048b2', '00000000-0000-0000-0000-0000000048a2', 'Sin Wompi', 'sin-wompi-249', 'Cali', 'CO', 20);
update public.negocio set estado = 'ACTIVO' where id in ('00000000-0000-0000-0000-0000000048b1','00000000-0000-0000-0000-0000000048b2');
update public.suscripcion set estado = 'ACTIVA' where negocio_id in ('00000000-0000-0000-0000-0000000048b1','00000000-0000-0000-0000-0000000048b2');
insert into public.sede (id, negocio_id, nombre, direccion, ciudad) values
  ('00000000-0000-0000-0000-0000000048c1', '00000000-0000-0000-0000-0000000048b1', 'S', 'D', 'Cali'),
  ('00000000-0000-0000-0000-0000000048c2', '00000000-0000-0000-0000-0000000048b2', 'S', 'D', 'Cali');
insert into public.reserva (id, cliente_id, negocio_id, sede_id, hora_inicio, hora_fin, estado, monto_total, monto_sena, expira_at) values
  ('00000000-0000-0000-0000-0000000048d1', '00000000-0000-0000-0000-0000000048a3', '00000000-0000-0000-0000-0000000048b1', '00000000-0000-0000-0000-0000000048c1', now() + interval '3 days', now() + interval '3 days 1 hour', 'PENDIENTE_PAGO', 40000, 10000, now() + interval '10 minutes'),
  ('00000000-0000-0000-0000-0000000048d2', '00000000-0000-0000-0000-0000000048a3', '00000000-0000-0000-0000-0000000048b2', '00000000-0000-0000-0000-0000000048c2', now() + interval '4 days', now() + interval '4 days 1 hour', 'PENDIENTE_PAGO', 40000, 10000, now() + interval '10 minutes');
insert into public.aceptacion_politica_reserva (reserva_id, cliente_id, negocio_id, politica, texto_aceptado, version_politica, zona_horaria, monto_sena, hora_inicio_reserva)
select r.id, r.cliente_id, r.negocio_id, '{}'::jsonb, 'ok', 1, 'America/Bogota', r.monto_sena, r.hora_inicio from public.reserva r where r.id in ('00000000-0000-0000-0000-0000000048d1','00000000-0000-0000-0000-0000000048d2');
insert into public.membresia_plan (id, negocio_id, nombre, precio, duracion_meses) values
  ('00000000-0000-0000-0000-0000000048e1', '00000000-0000-0000-0000-0000000048b1', 'Plan Con', 80000, 1),
  ('00000000-0000-0000-0000-0000000048e2', '00000000-0000-0000-0000-0000000048b2', 'Plan Sin', 80000, 1);

-- Solo el negocio 1 tiene Wompi activo; el 2 tiene únicamente Mercado Pago "conectado" para probar que ya no cuenta.
insert into public.wompi_credencial (negocio_id, public_key, private_key_enc, integrity_secret_enc, events_secret_enc, entorno, activa, verificada_at)
values ('00000000-0000-0000-0000-0000000048b1', 'pub_test_abc123XYZ', 'v1.a.b.c', 'v1.a.b.c', 'v1.a.b.c', 'SANDBOX', true, now());
insert into public.conexion_pago_negocio (negocio_id, proveedor, estado, access_token_cifrado, cuenta_externa_id, token_expira_at)
values ('00000000-0000-0000-0000-0000000048b2', 'MERCADOPAGO', 'CONECTADA', 'v1.a.b.c', '123456', now() + interval '90 days');

create or replace function pg_temp._como(p_uid uuid, p_rol text default 'authenticated') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_rol)::text, true) $$;
create or replace function pg_temp._rechaza(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then if sqlerrm like '%' || p_msg || '%' then return; end if; raise exception 'FALLA 249: esperaba % y fue: %', p_msg, sqlerrm; end;
  raise exception 'FALLA 249: debía fallar con % y no falló (%)', p_msg, p_sql;
end $$;

-- 1. Proveedor en línea: solo Wompi; Mercado Pago conectado ya no habilita nada.
do $$ begin
  if public.negocio_proveedor_en_linea('00000000-0000-0000-0000-0000000048b1') <> 'WOMPI' then raise exception 'FALLA 249: proveedor esperado WOMPI'; end if;
  if public.negocio_proveedor_en_linea('00000000-0000-0000-0000-0000000048b2') is not null then raise exception 'FALLA 249: Mercado Pago aún cuenta como pasarela en línea'; end if;
  raise notice 'OK 249-1: proveedor en línea';
end $$;

-- 2. Con Wompi: anticipo, gift card y membresía nacen como WOMPI, a cuenta del negocio y sin comisión.
select pg_temp._como('00000000-0000-0000-0000-0000000048a3');
do $$ declare p public.pago; begin
  p := public.crear_pago_sena('00000000-0000-0000-0000-0000000048d1');
  if p.pasarela <> 'WOMPI' or p.cuenta_cobro <> 'NEGOCIO' or p.marketplace_fee <> 0 or p.monto <> 10000 then raise exception 'FALLA 249: anticipo mal creado: %', row_to_json(p); end if;
  p := public.crear_gift_card('00000000-0000-0000-0000-0000000048b1', 50000, '1234');
  if p.pasarela <> 'WOMPI' or p.tipo <> 'GIFT_CARD' or p.cuenta_cobro <> 'NEGOCIO' or p.marketplace_fee <> 0 then raise exception 'FALLA 249: gift card mal creada: %', row_to_json(p); end if;
  p := public.suscribirse_membresia('00000000-0000-0000-0000-0000000048e1');
  if p.pasarela <> 'WOMPI' or p.tipo <> 'MEMBRESIA' or p.monto <> 80000 or p.marketplace_fee <> 0 then raise exception 'FALLA 249: membresía mal creada: %', row_to_json(p); end if;
  raise notice 'OK 249-2: cobros con Wompi';
end $$;

-- 3. Sin Wompi: nada se crea (ni el pago ni la gift card huérfana) y el error es claro; no hay vuelta a Mercado Pago.
select pg_temp._rechaza($$select public.crear_pago_sena('00000000-0000-0000-0000-0000000048d2')$$, 'NEGOCIO_SIN_PAGO_EN_LINEA');
select pg_temp._rechaza($$select public.crear_gift_card('00000000-0000-0000-0000-0000000048b2', 50000, '1234')$$, 'NEGOCIO_SIN_PAGO_EN_LINEA');
select pg_temp._rechaza($$select public.suscribirse_membresia('00000000-0000-0000-0000-0000000048e2')$$, 'NEGOCIO_SIN_PAGO_EN_LINEA');
select pg_temp._como(null, 'postgres');
do $$ begin
  if exists (select 1 from public.pago where negocio_id = '00000000-0000-0000-0000-0000000048b2') then raise exception 'FALLA 249: quedó un pago de un negocio sin Wompi'; end if;
  if exists (select 1 from public.gift_card where negocio_id = '00000000-0000-0000-0000-0000000048b2') then raise exception 'FALLA 249: quedó una gift card sin cobro posible'; end if;
  if exists (select 1 from public.pago where pasarela in ('MERCADOPAGO','MERCADO_PAGO') and negocio_id in ('00000000-0000-0000-0000-0000000048b1','00000000-0000-0000-0000-0000000048b2')) then raise exception 'FALLA 249: se creó un cobro por Mercado Pago'; end if;
  raise notice 'OK 249-3: sin Wompi no hay cobro en línea';
end $$;

-- 4. Permisos intactos (los tres roles): las funciones siguen para authenticated y no para anon/public.
do $$ declare f text; begin
  foreach f in array array['crear_gift_card(uuid,numeric,text,text,text,integer,text,text)','suscribirse_membresia(uuid)'] loop
    if has_function_privilege('anon', 'public.' || f, 'execute') then raise exception 'FALLA 249: % accesible a anon', f; end if;
    if not has_function_privilege('authenticated', 'public.' || f, 'execute') then raise exception 'FALLA 249: % no accesible a authenticated', f; end if;
  end loop;
  raise notice 'OK 249-4: permisos';
end $$;

-- 5. Confirmación: un evento aprobado de Wompi activa la gift card y la membresía (mismo `aplicar_evento_pago`, idempotente).
select pg_temp._como(null, 'service_role');
do $$ declare pg_ public.pago; pm public.pago; r jsonb; r2 jsonb; begin
  select * into pg_ from public.pago where tipo = 'GIFT_CARD' and negocio_id = '00000000-0000-0000-0000-0000000048b1' order by created_at desc limit 1;
  select * into pm from public.pago where tipo = 'MEMBRESIA' and negocio_id = '00000000-0000-0000-0000-0000000048b1' order by created_at desc limit 1;
  r := public.aplicar_evento_pago(pg_.id, 'tx-gc-1', 'APROBADO', '{"status":"APPROVED","live_mode":false}'::jsonb);
  r2 := public.aplicar_evento_pago(pg_.id, 'tx-gc-1', 'APROBADO', '{"status":"APPROVED","live_mode":false}'::jsonb);
  if (r->>'procesado')::boolean is not true then raise exception 'FALLA 249: gift card no procesada: %', r; end if;
  if (r2->>'procesado')::boolean is true then raise exception 'FALLA 249: el reenvío del evento se aplicó dos veces'; end if;
  if (select estado::text from public.gift_card where id = (pg_.metadata->>'gift_card_id')::uuid) = 'BLOQUEADA' then raise exception 'FALLA 249: la gift card sigue bloqueada tras el pago'; end if;
  r := public.aplicar_evento_pago(pm.id, 'tx-m-1', 'APROBADO', '{"status":"APPROVED","live_mode":false}'::jsonb);
  if (r->>'procesado')::boolean is not true then raise exception 'FALLA 249: membresía no procesada: %', r; end if;
  if not exists (select 1 from public.cliente_membresia where plan_id = '00000000-0000-0000-0000-0000000048e1' and cliente_id = '00000000-0000-0000-0000-0000000048a3') then raise exception 'FALLA 249: no se creó la membresía del cliente'; end if;
  raise notice 'OK 249-5: confirmación de gift card y membresía';
end $$;
