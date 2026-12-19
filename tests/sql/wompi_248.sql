-- Pruebas de 248: Wompi con credenciales propias de la barbería. Se corre en una transacción con ROLLBACK (correr_248.sh). Base LOCAL únicamente.
grant select, insert, update, delete on all tables in schema public to service_role;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000047a1', 'dueno248@t.l', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000047a2', 'otro248@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('00000000-0000-0000-0000-0000000047a1', 'D'), ('00000000-0000-0000-0000-0000000047a2', 'O') on conflict (id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, sena_pct) values
  ('00000000-0000-0000-0000-0000000047b1', '00000000-0000-0000-0000-0000000047a1', 'Con Wompi', 'con-wompi-248', 'Cali', 'CO', 20),
  ('00000000-0000-0000-0000-0000000047b2', '00000000-0000-0000-0000-0000000047a2', 'Sin Wompi', 'sin-wompi-248', 'Cali', 'CO', 20);
update public.suscripcion set estado = 'ACTIVA' where negocio_id in ('00000000-0000-0000-0000-0000000047b1','00000000-0000-0000-0000-0000000047b2');

create or replace function pg_temp._como(p_uid uuid, p_rol text default 'authenticated') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_rol)::text, true) $$;
create or replace function pg_temp._rechaza(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then if sqlerrm like '%' || p_msg || '%' then return; end if; raise exception 'FALLA 248: esperaba % y fue: %', p_msg, sqlerrm; end;
  raise exception 'FALLA 248: debía fallar con % y no falló (%)', p_msg, p_sql;
end $$;

-- 1. Permisos de las funciones (los tres roles, siempre).
do $$ declare f text; begin
  foreach f in array array['wompi_marcar_verificada(uuid,boolean,text)','wompi_marcar_eventos_verificados(uuid)','wompi_registrar_intento(uuid)','wompi_intento_actualizar(text,text,text)'] loop
    if has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute') then
      raise exception 'FALLA 248: % accesible a un rol de la API', f; end if;
  end loop;
  if has_function_privilege('anon', 'public.wompi_credenciales_guardar(uuid,text,text,text,text)', 'execute') then raise exception 'FALLA 248: guardar visible a anon'; end if;
  if not has_function_privilege('authenticated', 'public.wompi_credenciales_guardar(uuid,text,text,text,text)', 'execute') then raise exception 'FALLA 248: el dueño (authenticated) no puede guardar'; end if;
  if has_table_privilege('authenticated', 'public.wompi_credencial', 'select') or has_table_privilege('anon', 'public.wompi_credencial', 'select') then raise exception 'FALLA 248: la tabla de credenciales es legible por la API'; end if;
  raise notice 'OK 248-1: permisos';
end $$;

-- 2. Autorización y validación al guardar.
select pg_temp._como('00000000-0000-0000-0000-0000000047a2');
select pg_temp._rechaza($$select public.wompi_credenciales_guardar('00000000-0000-0000-0000-0000000047b1','pub_test_abc123','v1.a.b.c','v1.a.b.c','v1.a.b.c')$$, 'NO_AUTORIZADO');
select pg_temp._como('00000000-0000-0000-0000-0000000047a1');
select pg_temp._rechaza($$select public.wompi_credenciales_guardar('00000000-0000-0000-0000-0000000047b1','pk_malo','v1.a.b.c','v1.a.b.c','v1.a.b.c')$$, 'LLAVE_PUBLICA_INVALIDA');
select pg_temp._rechaza($$select public.wompi_credenciales_guardar('00000000-0000-0000-0000-0000000047b1','pub_test_abc123','secreto-en-claro','v1.a.b.c','v1.a.b.c')$$, 'SECRETOS_SIN_CIFRAR');
select pg_temp._rechaza($$select public.wompi_credenciales_estado('00000000-0000-0000-0000-0000000047b2')$$, 'NO_AUTORIZADO');
do $$ begin raise notice 'OK 248-2: autorización y validación'; end $$;

-- 3. Guardar → estado sin secretos → no se activa sin probar la conexión → activar → cobra con Wompi.
do $$ declare j jsonb; begin
  perform public.wompi_credenciales_guardar('00000000-0000-0000-0000-0000000047b1','pub_test_abc123XYZ','v1.p.p.p','v1.i.i.i','v1.e.e.e');
  j := public.wompi_credenciales_estado('00000000-0000-0000-0000-0000000047b1');
  if j->>'estado' <> 'GUARDADA' then raise exception 'FALLA 248: estado esperado GUARDADA, fue %', j->>'estado'; end if;
  if j::text like '%v1.%' or j::text like '%abc123XYZ%' then raise exception 'FALLA 248: el estado filtró un secreto o la llave completa: %', j; end if;
  begin perform public.wompi_credenciales_activar('00000000-0000-0000-0000-0000000047b1', true); raise exception 'FALLA 248: activó sin verificar';
  exception when others then if sqlerrm not like '%CONEXION_NO_VERIFICADA%' then raise; end if; end;
  raise notice 'OK 248-3: estado sin secretos y activación bloqueada sin verificación';
end $$;
select pg_temp._como(null, 'service_role');
select public.wompi_marcar_verificada('00000000-0000-0000-0000-0000000047b1', true);
select pg_temp._como('00000000-0000-0000-0000-0000000047a1');
do $$ begin
  perform public.wompi_credenciales_activar('00000000-0000-0000-0000-0000000047b1', true);
  if not public.negocio_cobra_con_wompi('00000000-0000-0000-0000-0000000047b1') then raise exception 'FALLA 248: activa y no cobra'; end if;
  if public.negocio_proveedor_en_linea('00000000-0000-0000-0000-0000000047b1') <> 'WOMPI' then raise exception 'FALLA 248: proveedor esperado WOMPI'; end if;
  if public.negocio_cobra_con_wompi('00000000-0000-0000-0000-0000000047b2') then raise exception 'FALLA 248: negocio sin credenciales cobra'; end if;
  if not public.negocio_cobra_en_linea('00000000-0000-0000-0000-0000000047b1') then raise exception 'FALLA 248: cobra_en_linea no incluye Wompi'; end if;
  raise notice 'OK 248-4: activa y cobra con Wompi';
end $$;

-- 4. Cambiar una credencial desactiva el cobro hasta volver a probar.
do $$ begin
  perform public.wompi_credenciales_guardar('00000000-0000-0000-0000-0000000047b1','pub_test_abc123XYZ','v1.p2.p.p','v1.i.i.i','v1.e.e.e');
  if public.negocio_cobra_con_wompi('00000000-0000-0000-0000-0000000047b1') then raise exception 'FALLA 248: sigue activa tras cambiar credenciales'; end if;
  raise notice 'OK 248-5: cambio de credenciales exige re-verificar';
end $$;
select pg_temp._como(null, 'service_role');
select public.wompi_marcar_verificada('00000000-0000-0000-0000-0000000047b1', true);
select pg_temp._como('00000000-0000-0000-0000-0000000047a1');
select public.wompi_credenciales_activar('00000000-0000-0000-0000-0000000047b1', true);
select pg_temp._como(null, 'postgres');

-- 5. Guardas del pago: solo barbería, solo con cuenta activa, sin comisión.
do $$ declare p public.pago; begin
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000047b1', 'GIFT_CARD', 30000, 'PENDIENTE', 'WOMPI') returning * into p;
  if p.cuenta_cobro <> 'NEGOCIO' or p.conexion_pago_id is not null or p.marketplace_fee <> 0 then raise exception 'FALLA 248: cobro Wompi mal asignado'; end if;
  begin insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000047b2', 'GIFT_CARD', 30000, 'PENDIENTE', 'WOMPI');
    raise exception 'FALLA 248: cobró sin cuenta'; exception when others then if sqlerrm not like '%NEGOCIO_SIN_CUENTA_PAGO%' then raise; end if; end;
  begin insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000047b1', 'SUSCRIPCION', 50000, 'PENDIENTE', 'WOMPI');
    raise exception 'FALLA 248: dinero de TAWILSTACK por Wompi'; exception when others then if sqlerrm not like '%WOMPI_SOLO_COBROS_DE_BARBERIA%' then raise; end if; end;
  raise notice 'OK 248-6: guardas del pago';
end $$;

-- 6. Intentos: referencias deterministas, únicas e incrementales; solo el servidor.
do $$ declare p public.pago; r1 text; r2 text; begin
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000047b1', 'GIFT_CARD', 45000, 'PENDIENTE', 'WOMPI') returning * into p;
  begin perform public.wompi_registrar_intento(p.id); raise exception 'FALLA 248: un no-servidor registró un intento';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  r1 := public.wompi_registrar_intento(p.id); r2 := public.wompi_registrar_intento(p.id);
  if r1 = r2 or r1 <> 'SN-' || replace(p.id::text, '-', '') || '-1' or r2 not like '%-2' then raise exception 'FALLA 248: referencias % / %', r1, r2; end if;
  perform public.wompi_intento_actualizar(r1, 'tx-1', 'DECLINED');
  if (select transaccion_id from public.wompi_intento where referencia = r1) <> 'tx-1' then raise exception 'FALLA 248: no guardó la transacción'; end if;
  raise notice 'OK 248-7: intentos y referencias';
end $$;
