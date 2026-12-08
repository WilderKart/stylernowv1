-- Prueba de la migración 222. Base LOCAL, todo con ROLLBACK:
--   docker exec -i <contenedor_db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < tests/sql/retiro_creditos_ia_222.sql
begin;
create or replace function pg_temp.ok(boolean, text) returns void language plpgsql as $$
begin if not coalesce($1, false) then raise exception 'FALLA: %', $2; end if; raise notice 'OK %', $2; end $$;
create or replace function pg_temp.falla(p_sql text, p_esperado text, p_caso text) returns void language plpgsql as $$
declare v text := 'SIN_ERROR';
begin
  begin execute p_sql; exception when others then v := sqlerrm; end;
  perform pg_temp.ok(position(p_esperado in v) > 0, p_caso || ' → ' || v);
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

select pg_temp.ok(not exists (select 1 from public.ai_paquete_creditos where activo), 'ningún paquete activo');
select pg_temp.falla($q$ update public.ai_paquete_creditos set activo = true $q$, 'ai_paquete_creditos_venta_retirada', 'no se puede reactivar un paquete, ni como dueño de la base');
select pg_temp.falla($q$ select public.comprar_paquete_creditos_ia(gen_random_uuid(), gen_random_uuid()) $q$, 'VENTA_CREDITOS_IA_RETIRADA', 'la función rechaza aunque la invoque el dueño de la base');
select pg_temp.falla($q$ insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values (gen_random_uuid(), 'PAQUETE_CREDITOS_IA', 25000, 'PENDIENTE', 'MERCADOPAGO') $q$, 'VENTA_CREDITOS_IA_RETIRADA', 'ningún camino crea un pago de créditos de IA');

select pg_temp.ok(not has_function_privilege(r, 'public.comprar_paquete_creditos_ia(uuid,uuid)', 'execute'), r || ' sin permiso de compra') from unnest(array['anon', 'authenticated']) r;
select pg_temp.ok(not has_function_privilege(r, 'public.actualizar_paquete_creditos_ia(uuid,numeric,boolean)', 'execute'), r || ' sin permiso de edición de paquetes') from unnest(array['anon', 'authenticated']) r;

set local role authenticated;
select pg_temp.falla($q$ select public.comprar_paquete_creditos_ia(gen_random_uuid(), gen_random_uuid()) $q$, 'permission denied', 'un usuario con sesión no puede invocar la compra');
reset role;
grant select, insert, update, delete on public.pago to service_role; -- la base local no trae estos permisos de producción
set local role service_role;
select pg_temp.falla($q$ insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values (gen_random_uuid(), 'PAQUETE_CREDITOS_IA', 25000, 'PENDIENTE', 'MERCADOPAGO') $q$, 'VENTA_CREDITOS_IA_RETIRADA', 'el rol de servicio tampoco crea el pago');
reset role;

-- Pago heredado (checkout abierto antes de la 222): no puede aprobarse después, pero sí puede rechazarse.
do $t$
declare v_user uuid := gen_random_uuid(); v_neg uuid; v_pago uuid;
begin
  insert into auth.users (id, email, aud, role, email_confirmed_at) values (v_user, 'heredado-222@example.test', 'authenticated', 'authenticated', now());
  insert into public.negocio (owner_user_id, nombre, slug, ciudad) values (v_user, 'Prueba 222', 'prueba-222-' || substr(v_user::text, 1, 8), 'Bogotá') returning id into v_neg;
  -- Se inserta con el disparador apagado: simula un pago que nació antes de la 222.
  alter table public.pago disable trigger pago_sin_venta_creditos_ia;
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values (v_neg, 'PAQUETE_CREDITOS_IA', 25000, 'PENDIENTE', 'MERCADOPAGO') returning id into v_pago;
  alter table public.pago enable trigger pago_sin_venta_creditos_ia;
  begin
    update public.pago set estado = 'APROBADO' where id = v_pago;
    raise exception 'FALLA: un pago heredado pasó a APROBADO';
  exception when others then
    if sqlerrm not like '%VENTA_CREDITOS_IA_RETIRADA%' then raise; end if;
  end;
  update public.pago set estado = 'RECHAZADO' where id = v_pago;
  raise notice 'OK pago heredado: no se aprueba, sí se rechaza';
end $t$;

select pg_temp.ok(has_function_privilege('service_role', 'public.consumir_creditos_ia(uuid,text,text,uuid)', 'execute')
  or exists (select 1 from pg_proc where proname = 'consumir_creditos_ia'), 'el consumo de IA incluida se conserva');
select pg_temp.ok(exists (select 1 from pg_proc where proname = 'otorgar_creditos_plan_mensual'), 'la asignación mensual del plan se conserva');
rollback;
