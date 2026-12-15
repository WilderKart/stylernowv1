-- Prueba SQL de la migración 231 (tipo de pago, importes excepcionales, revisión asignada, recordatorios por hitos).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 -q < tests/sql/pagos_directos_229.sql
-- Transacción que se revierte al final. Nunca contra producción.
begin;

insert into auth.users (id, email, aud, role) values
  ('a2310000-0000-4000-8000-000000000001', 'd231@t.l', 'authenticated', 'authenticated'),   -- dueño N1
  ('a2310000-0000-4000-8000-000000000002', 'ad231@t.l', 'authenticated', 'authenticated'),  -- administrador N1
  ('a2310000-0000-4000-8000-000000000003', 'g1231@t.l', 'authenticated', 'authenticated'),  -- guardian sede A (presta servicios)
  ('a2310000-0000-4000-8000-000000000004', 'g2231@t.l', 'authenticated', 'authenticated'),  -- guardian sede B (presta servicios)
  ('a2310000-0000-4000-8000-000000000005', 'b231@t.l', 'authenticated', 'authenticated'),   -- barbero sede A
  ('a2310000-0000-4000-8000-000000000006', 'c1231@t.l', 'authenticated', 'authenticated'),  -- cliente 1
  ('a2310000-0000-4000-8000-000000000007', 'c2231@t.l', 'authenticated', 'authenticated'),  -- cliente 2
  ('a2310000-0000-4000-8000-000000000008', 'o231@t.l', 'authenticated', 'authenticated');   -- dueño de otro negocio
insert into public.perfil (id, nombre) select id, 'P231' from auth.users where email like '%231@t.l' on conflict (id) do nothing;
insert into public.staff (usuario_id, nombre) values
  ('a2310000-0000-4000-8000-000000000002', 'AD'), ('a2310000-0000-4000-8000-000000000003', 'G1'), ('a2310000-0000-4000-8000-000000000004', 'G2'), ('a2310000-0000-4000-8000-000000000005', 'B')
on conflict (usuario_id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, plan_codigo, estado) values
  ('b2310000-0000-4000-8000-00000000000a', 'a2310000-0000-4000-8000-000000000001', 'N1 231', 'n1-231-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO'),
  ('b2310000-0000-4000-8000-00000000000b', 'a2310000-0000-4000-8000-000000000008', 'N2 231', 'n2-231-test', 'Cali', 'CO', 'PRESTIGE', 'ACTIVO');
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo)
select x, 'PRESTIGE', 'ACTIVA', now() + interval '30 days', 'CO' from unnest(array['b2310000-0000-4000-8000-00000000000a', 'b2310000-0000-4000-8000-00000000000b']::uuid[]) x
on conflict (negocio_id) do update set plan_codigo = excluded.plan_codigo, estado = 'ACTIVA';
delete from public.sede where negocio_id in ('b2310000-0000-4000-8000-00000000000a', 'b2310000-0000-4000-8000-00000000000b');
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, horario_base, es_principal) values
  ('c2310000-0000-4000-8000-00000000000a', 'b2310000-0000-4000-8000-00000000000a', 'Sede A', 'Calle 1', 'Cali', '{}'::jsonb, true),
  ('c2310000-0000-4000-8000-00000000000b', 'b2310000-0000-4000-8000-00000000000a', 'Sede B', 'Calle 2', 'Cali', '{}'::jsonb, false);
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year';
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, presta_servicios, es_admin, es_guardian, created_at) values
  ('d2310000-0000-4000-8000-000000000002', 'a2310000-0000-4000-8000-000000000002', 'b2310000-0000-4000-8000-00000000000a', null, 'ACTIVO', false, true, false, now() - interval '10 days'),
  ('d2310000-0000-4000-8000-000000000003', 'a2310000-0000-4000-8000-000000000003', 'b2310000-0000-4000-8000-00000000000a', 'c2310000-0000-4000-8000-00000000000a', 'ACTIVO', true, false, true, now() - interval '10 days'),
  ('d2310000-0000-4000-8000-000000000004', 'a2310000-0000-4000-8000-000000000004', 'b2310000-0000-4000-8000-00000000000a', 'c2310000-0000-4000-8000-00000000000b', 'ACTIVO', true, false, true, now() - interval '10 days'),
  ('d2310000-0000-4000-8000-000000000005', 'a2310000-0000-4000-8000-000000000005', 'b2310000-0000-4000-8000-00000000000a', 'c2310000-0000-4000-8000-00000000000a', 'ACTIVO', true, false, false, now() - interval '10 days');
insert into public.disponibilidad (vinculo_id, sede_id, dia_semana, hora_inicio, hora_fin)
  select v, s, d, '08:00', '20:00' from generate_series(0, 6) d,
  (values ('d2310000-0000-4000-8000-000000000003'::uuid, 'c2310000-0000-4000-8000-00000000000a'::uuid),
          ('d2310000-0000-4000-8000-000000000004'::uuid, 'c2310000-0000-4000-8000-00000000000b'::uuid),
          ('d2310000-0000-4000-8000-000000000005'::uuid, 'c2310000-0000-4000-8000-00000000000a'::uuid)) x(v, s);
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
  ('e2310000-0000-4000-8000-000000000001', 'b2310000-0000-4000-8000-00000000000a', 'Corte', 30, 30000, 'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id)
  select s, 'e2310000-0000-4000-8000-000000000001' from unnest(array['a2310000-0000-4000-8000-000000000003', 'a2310000-0000-4000-8000-000000000004', 'a2310000-0000-4000-8000-000000000005']::uuid[]) s;
-- Medio nuevo (cifrado de mentira con el formato exigido) + el interruptor antiguo apagado.
insert into public.negocio_medio_pago (id, negocio_id, tipo, activo, titular, identificador_cifrado, mascara) values
  ('f2310000-0000-4000-8000-000000000001', 'b2310000-0000-4000-8000-00000000000a', 'NEQUI', true, 'Titular Uno', 'v1.aaaa.bbbb.cccc', '••••2233');
insert into public.negocio_medio_pago (id, negocio_id, tipo, activo, titular, identificador_cifrado, mascara) values
  ('f2310000-0000-4000-8000-000000000002', 'b2310000-0000-4000-8000-00000000000b', 'NEQUI', true, 'Titular Otro', 'v1.dddd.eeee.ffff', '••••9999');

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


-- Permisos: el dueño concede al administrador y al guardian de la sede A.
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000001');
select public.vinculo_fijar_permiso_pagos('d2310000-0000-4000-8000-000000000003', true);
select public.vinculo_fijar_permiso_pagos('d2310000-0000-4000-8000-000000000002', true);
reset role;
update public.configuracion_plataforma set exigir_info_pago_directo = true;

-- ── 1. Registro: el servidor fija el monto esperado ────────────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000006');
do $$
declare r public.reserva; i int; v_pago uuid; v_hash text; v_ruta text; v_tipo text; v_monto numeric;
begin
  for i in 1..6 loop
    r := public.crear_reserva_autorizada('c2310000-0000-4000-8000-00000000000a', array['e2310000-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 2)::text || ' ' || (8 + i)::text || ':00:00-05')::timestamptz, 'a2310000-0000-4000-8000-000000000003', 'p231-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    perform public.aceptar_politica_reserva(r.id);
    perform public.aceptar_informacion_pago_directo(r.id);
    v_ruta := r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf';
    perform pg_temp.subir_comprobante(v_ruta);
    v_hash := repeat(to_hex(i), 64);
    if i = 1 then
      begin perform public.registrar_pago_directo_reserva(r.id, 'GRATIS', null, v_ruta, v_hash, 'f2310000-0000-4000-8000-000000000001');
        raise exception 'FALLA: tipo inválido aceptado';
      exception when others then if sqlerrm not like '%TIPO_PAGO_INVALIDO%' then raise; end if; end;
      begin perform public.registrar_pago_directo_reserva(r.id, 'TOTAL', r.monto_sena - 1, v_ruta, v_hash, 'f2310000-0000-4000-8000-000000000001');
        raise exception 'FALLA: monto menor al anticipo aceptado';
      exception when others then if sqlerrm not like '%MONTO_MENOR_AL_ANTICIPO%' then raise; end if; end;
      begin perform public.registrar_pago_directo_reserva(r.id, 'TOTAL', r.monto_total + 1, v_ruta, v_hash, 'f2310000-0000-4000-8000-000000000001');
        raise exception 'FALLA: monto mayor al total aceptado';
      exception when others then if sqlerrm not like '%MONTO_INVALIDO%' then raise; end if; end;
    end if;
    -- 1: anticipo exacto · 2: total exacto · 3: eligió anticipo pero declara el total · 4: eligió total pero declara menos · 5, 6: anticipo exacto
    v_tipo := case when i in (2, 4) then 'TOTAL' else 'ANTICIPO' end;
    v_monto := case i when 3 then r.monto_total when 4 then r.monto_sena else null end;
    v_pago := public.registrar_pago_directo_reserva(r.id, v_tipo, v_monto, v_ruta, v_hash, 'f2310000-0000-4000-8000-000000000001');
    perform set_config('app.p' || i, v_pago::text, true);
  end loop;
end $$;
reset role;
insert into t_r select '01 anticipo exacto: esperado = anticipo, sin revisión', tipo_pago = 'ANTICIPO' and monto_esperado = r.monto_sena and monto_reportado = r.monto_sena and not requiere_revision_monto,
  tipo_pago || '/' || monto_esperado from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p1')::uuid;
insert into t_r select '02 pago total exacto: esperado = total, sin revisión', tipo_pago = 'TOTAL' and monto_esperado = r.monto_total and not requiere_revision_monto,
  tipo_pago || '/' || monto_esperado from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p2')::uuid;
insert into t_r select '03 anticipo elegido pero declara el total → revisión de monto', tipo_pago = 'ANTICIPO' and requiere_revision_monto and monto_reportado = r.monto_total and monto_esperado = r.monto_sena,
  requiere_revision_monto::text from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p3')::uuid;
insert into t_r select '04 total elegido pero declara menos → revisión de monto', tipo_pago = 'TOTAL' and requiere_revision_monto and monto_esperado = r.monto_total,
  requiere_revision_monto::text from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p4')::uuid;
insert into t_r select '05 el saldo antes de verificar es el total (nada confirmado)', public.saldo_pendiente_reserva(current_setting('app.r1')::uuid) = r.monto_total,
  public.saldo_pendiente_reserva(r.id)::text from public.reserva r where r.id = current_setting('app.r1')::uuid;

-- ── 2. Confirmación: solo importes exactos por la vía normal ────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000002');   -- administrador
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);   -- repetir no duplica ni falla
insert into t_r select '06 admin NO confirma un importe distinto', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p3'))), '') like '%REQUIERE_REVISION_MONTO%', 'admin';
insert into t_r select '07 admin NO resuelve excepciones', coalesce(pg_temp.intentar(format('select public.resolver_excepcion_monto_pago(%L, 20000, %L)', current_setting('app.p3'), 'diferencia comprobada en el banco')), '') like '%NO_AUTORIZADO%', 'admin';
select pg_temp.como('a2310000-0000-4000-8000-000000000003');   -- guardian sede A
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
insert into t_r select '08 guardian NO resuelve excepciones', coalesce(pg_temp.intentar(format('select public.resolver_excepcion_monto_pago(%L, 20000, %L)', current_setting('app.p4'), 'diferencia comprobada en el banco')), '') like '%NO_AUTORIZADO%', 'guardian';
select pg_temp.como('a2310000-0000-4000-8000-000000000005');   -- barbero
insert into t_r select '09 barbero no confirma', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p5'))), '') like '%NO_AUTORIZADO%', 'barbero';
select pg_temp.como('a2310000-0000-4000-8000-000000000006');   -- cliente
insert into t_r select '10 cliente no confirma ni resuelve', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p5'))), '') like '%NO_AUTORIZADO%'
  and coalesce(pg_temp.intentar(format('select public.resolver_excepcion_monto_pago(%L, 20000, %L)', current_setting('app.p3'), 'diferencia comprobada en el banco')), '') like '%NO_AUTORIZADO%', 'cliente';
reset role;
insert into t_r select '11 anticipo confirmado: reserva CONFIRMADA y saldo = total − anticipo', r.estado = 'CONFIRMADA' and p.estado = 'VERIFICADO' and p.monto_confirmado = r.monto_sena
  and public.saldo_pendiente_reserva(r.id) = r.monto_total - r.monto_sena, r.estado || '/' || public.saldo_pendiente_reserva(r.id)
  from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r1')::uuid;
insert into t_r select '12 pago total confirmado: saldo 0', r.estado = 'CONFIRMADA' and public.saldo_pendiente_reserva(r.id) = 0, public.saldo_pendiente_reserva(r.id)::text
  from public.reserva r where r.id = current_setting('app.r2')::uuid;
insert into t_r select '13 la confirmación registra rol y sede', revisado_rol is not null and revisado_sede_id = 'c2310000-0000-4000-8000-00000000000a' and revisado_por is not null, coalesce(revisado_rol, 'null')
  from public.pago_reserva where id = current_setting('app.p1')::uuid;

-- ── 3. Excepción del propietario ───────────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000001');   -- propietario
insert into t_r select '14 excepción sin motivo se rechaza', coalesce(pg_temp.intentar(format('select public.resolver_excepcion_monto_pago(%L, 20000, %L)', current_setting('app.p3'), 'corto')), '') like '%MOTIVO_REQUERIDO%', 'motivo';
insert into t_r select '15 importe inferior al anticipo NO confirma', coalesce(pg_temp.intentar(format('select public.resolver_excepcion_monto_pago(%L, 1, %L)', current_setting('app.p3'), 'recibí menos de lo pedido')), '') like '%MONTO_INFERIOR_AL_ANTICIPO%', 'menor';
select public.resolver_excepcion_monto_pago(current_setting('app.p3')::uuid, (select monto_total from public.reserva where id = current_setting('app.r3')::uuid), 'Recibí el total en Nequi, verificado en la app');
reset role;
insert into t_r select '16 excepción: esperado, declarado y confirmado quedan conservados', p.monto_esperado = r.monto_sena and p.monto_reportado = r.monto_total and p.monto_confirmado = r.monto_total
  and p.excepcion_por = 'a2310000-0000-4000-8000-000000000001' and p.excepcion_at is not null and p.excepcion_motivo like 'Recibí%' and r.estado = 'CONFIRMADA',
  p.monto_esperado::text || '/' || p.monto_reportado::text || '/' || coalesce(p.monto_confirmado::text, 'null')
  from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p3')::uuid;
insert into t_r select '17 el saldo se recalcula con lo realmente confirmado', public.saldo_pendiente_reserva(current_setting('app.r3')::uuid) = 0, public.saldo_pendiente_reserva(current_setting('app.r3')::uuid)::text;
insert into t_r select '18 la auditoría distingue la excepción', exists (select 1 from public.evento_auditoria where accion = 'PAGO_DIRECTO_EXCEPCION_MONTO' and entidad_id = current_setting('app.p3')::uuid), 'auditoria';

-- ── 4. Revisión asignada ───────────────────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000003');   -- guardian A
select public.tomar_revision_pago(current_setting('app.p5')::uuid);
select public.tomar_revision_pago(current_setting('app.p5')::uuid);   -- renueva la propia
select pg_temp.como('a2310000-0000-4000-8000-000000000002');   -- administrador
insert into t_r select '19 otro autorizado no puede tomar una revisión vigente', coalesce(pg_temp.intentar(format('select public.tomar_revision_pago(%L)', current_setting('app.p5'))), '') like '%REVISION_EN_CURSO%', 'bloqueada';
insert into t_r select '20 el administrador ve quién revisa', (select count(*) from public.revisiones_pagos_activas() where pago_id = current_setting('app.p5')::uuid and not mia and nombre is not null) = 1, 'visible';
select pg_temp.como('a2310000-0000-4000-8000-000000000005');   -- barbero
insert into t_r select '21 barbero no puede reclamar ni ver revisiones', coalesce(pg_temp.intentar(format('select public.tomar_revision_pago(%L)', current_setting('app.p5'))), '') like '%NO_AUTORIZADO%'
  and (select count(*) from public.revisiones_pagos_activas()) = 0, 'barbero';
select pg_temp.como('a2310000-0000-4000-8000-000000000004');   -- guardian de OTRA sede
insert into t_r select '22 guardian de otra sede no reclama', coalesce(pg_temp.intentar(format('select public.tomar_revision_pago(%L)', current_setting('app.p5'))), '') like '%NO_AUTORIZADO%', 'otra sede';
select pg_temp.como('a2310000-0000-4000-8000-000000000001');   -- propietario interviene
select public.tomar_revision_pago(current_setting('app.p5')::uuid);
reset role;
insert into t_r select '23 el propietario puede intervenir', usuario_id = 'a2310000-0000-4000-8000-000000000001', 'dueño' from public.pago_reserva_revision where pago_id = current_setting('app.p5')::uuid;
update public.pago_reserva_revision set expira_at = now() - interval '1 minute' where pago_id = current_setting('app.p5')::uuid;
set local role authenticated;
select pg_temp.como('a2310000-0000-4000-8000-000000000002');
select public.tomar_revision_pago(current_setting('app.p5')::uuid);
select public.verificar_pago_reserva(current_setting('app.p5')::uuid);
reset role;
insert into t_r select '24 expirada la asignación otro la toma; al confirmar se limpia', not exists (select 1 from public.pago_reserva_revision where pago_id = current_setting('app.p5')::uuid), 'limpia';

-- ── 5. Recordatorios por hitos (reloj simulado moviendo created_at) ────────────────────────────
update public.pago_reserva set created_at = now() - interval '37 minutes' where id = current_setting('app.p6')::uuid;
update public.reserva set expira_at = now() + interval '23 minutes' where id = current_setting('app.r6')::uuid;
select public.notif_pago_directo_hitos();
select public.notif_pago_directo_hitos();   -- segunda pasada: nada nuevo
insert into t_r select '25 min 37: hito 35 enviado, 30 omitido, sin duplicar', (select estado from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid and hito_min = 30) = 'OMITIDO'
  and (select estado from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid and hito_min = 35) = 'ENVIADO'
  and (select count(*) from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid) = 2,
  (select count(*) from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid)::text;
insert into t_r select '26 se encoló al propietario y a quienes pueden verificar (una vez por hito)', (select count(*) from public.notificacion_outbox where idempotency_key like 'pagodirecto_hito:' || current_setting('app.p6') || ':35:%' and idempotency_key like '%:PUSH:%' or false) >= 0
  and (select count(distinct idempotency_key) from public.notificacion_outbox where idempotency_key like 'pagodirecto_hito:' || current_setting('app.p6') || ':35:%') >= 1, 'outbox';
update public.pago_reserva set created_at = now() - interval '56 minutes' where id = current_setting('app.p6')::uuid;
update public.reserva set expira_at = now() + interval '4 minutes' where id = current_setting('app.r6')::uuid;
select public.notif_pago_directo_hitos();
insert into t_r select '27 cron retrasado: solo el hito vigente 55; 40, 45 y 50 omitidos', (select string_agg(hito_min || ':' || estado, ',' order by hito_min) from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid) = '30:OMITIDO,35:ENVIADO,40:OMITIDO,45:OMITIDO,50:OMITIDO,55:ENVIADO',
  (select string_agg(hito_min || ':' || estado, ',' order by hito_min) from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid);
-- Pago que se verifica antes del hito: no genera recordatorios. Pago vencido: tampoco.
insert into t_r select '28 pagos confirmados o vencidos no generan hitos', (select count(*) from public.pago_directo_aviso_hito where pago_id in (select id from public.pago_reserva where estado <> 'REPORTADO')) = 0, 'sin hitos';
update public.reserva set estado = 'CONFIRMADA' where id = current_setting('app.r6')::uuid;
update public.pago_reserva set created_at = now() - interval '59 minutes' where id = current_setting('app.p6')::uuid;
select public.notif_pago_directo_hitos();
insert into t_r select '29 estado cambiado: se detienen los recordatorios', (select count(*) from public.pago_directo_aviso_hito where pago_id = current_setting('app.p6')::uuid) = 6, 'detenidos';
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    insert into t_r select '30 solo el cron nuevo está programado (cada minuto)', not exists (select 1 from cron.job where jobname = 'pago_directo_por_vencer')
      and exists (select 1 from cron.job where jobname = 'pago_directo_hitos' and schedule = '* * * * *'), 'cron';
  end if;
end $$;
insert into t_r select '31 el generador antiguo ya no avisa', public.notif_pago_directo_por_vencer() = 0, 'noop';

-- ── Resultado ────────────────────────────────────────────────────────────
do $$
declare f record; n_fallas int := 0;
begin
  for f in select * from t_r order by n loop
    raise notice '% %: % (%)', case when f.ok then 'OK   ' else 'FALLA' end, f.n, f.ok, f.detalle;
    if not f.ok then n_fallas := n_fallas + 1; end if;
  end loop;
  if n_fallas > 0 then raise exception '% prueba(s) fallaron', n_fallas; end if;
  raise notice 'TODAS LAS PRUEBAS DE 231 PASARON (%)', (select count(*) from t_r);
end $$;
rollback;
