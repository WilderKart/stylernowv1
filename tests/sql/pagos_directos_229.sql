-- Prueba SQL de la migración 229 (medios de pago, permiso para verificar pagos directos, retiro de Mercado Pago).
--   docker exec -i <contenedor_db_local> psql -U postgres -v ON_ERROR_STOP=1 -q < tests/sql/pagos_directos_229.sql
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

-- ── 0. El permiso nace apagado para todos ───────────────────────────────────────────────────────
insert into t_r select '01 permiso apagado para todos', count(*) = 0, count(*)::text
  from public.vinculo_staff_negocio where puede_verificar_pagos_directos;

-- ── 1. Concesión: solo el propietario; nadie se lo concede a sí mismo; barbero no puede tenerlo ──
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000002');   -- administrador
insert into t_r select '02 admin no se concede el permiso', coalesce(pg_temp.intentar($$select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000002', true)$$), '') like '%NO_AUTORIZADO%', 'rpc';
insert into t_r select '03 admin no se lo da a un guardian', coalesce(pg_temp.intentar($$select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000003', true)$$), '') like '%NO_AUTORIZADO%', 'rpc';
select pg_temp.como('a2290000-0000-4000-8000-000000000001');   -- dueño
insert into t_r select '04 permiso no aplica a barbero', coalesce(pg_temp.intentar($$select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000005', true)$$), '') like '%PERMISO_SOLO_ADMIN_O_GUARDIAN%', 'barbero';
select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000003', true);   -- guardian sede A
select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000002', true);   -- administrador
reset role;
insert into t_r select '05 dueño concede a guardian y admin', count(*) = 2, count(*)::text
  from public.vinculo_staff_negocio where puede_verificar_pagos_directos;
-- La tabla directa tampoco deja saltarse la regla (disparador): un administrador no puede escribir el permiso a otro miembro.
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000002');
select pg_temp.intentar($$update public.vinculo_staff_negocio set puede_verificar_pagos_directos = true where id = 'd2290000-0000-4000-8000-000000000004'$$);
reset role;
insert into t_r select '06 escritura directa de un admin no concede el permiso', not puede_verificar_pagos_directos, 'tabla' from public.vinculo_staff_negocio where id = 'd2290000-0000-4000-8000-000000000004';

-- ── 2. Reservas con comprobante: una en cada sede ───────────────────────────────────────────────
update public.configuracion_plataforma set exigir_info_pago_directo = true;   -- como en producción
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
do $$
declare r public.reserva; v_pago uuid; i int; v_sede uuid; v_staff uuid; v_hash text;
begin
  for i in 1..4 loop
    v_sede := case when i in (1, 3) then 'c2290000-0000-4000-8000-00000000000a'::uuid else 'c2290000-0000-4000-8000-00000000000b'::uuid end;
    v_staff := case when i in (1, 3) then 'a2290000-0000-4000-8000-000000000003'::uuid else 'a2290000-0000-4000-8000-000000000004'::uuid end;
    r := public.crear_reserva_autorizada(v_sede, array['e2290000-0000-4000-8000-000000000001']::uuid[],
           ((current_date + 2)::text || ' ' || (9 + i)::text || ':00:00-05')::timestamptz, v_staff, 'p229-' || i, true);
    perform set_config('app.r' || i, r.id::text, true);
    perform public.aceptar_politica_reserva(r.id);
    perform public.aceptar_informacion_pago_directo(r.id);
    perform pg_temp.subir_comprobante(r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf');
    v_hash := repeat(to_hex(i), 64);
    if i = 1 then
      -- Sin medio hay medios nuevos activos → se exige elegir uno; con medio de otro negocio → rechazado.
      begin perform public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf', v_hash);
        raise exception 'FALLA: se aceptó sin medio';
      exception when others then if sqlerrm not like '%MEDIO_REQUERIDO%' then raise; end if; end;
      begin perform public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf', v_hash, 'f2290000-0000-4000-8000-000000000002');
        raise exception 'FALLA: se aceptó un medio de otro negocio';
      exception when others then if sqlerrm not like '%MEDIO_NO_DISPONIBLE%' then raise; end if; end;
      begin perform public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf', v_hash, 'f2290000-0000-4000-8000-000000000001', 'ab');
        raise exception 'FALLA: referencia corta aceptada';
      exception when others then if sqlerrm not like '%REFERENCIA_INVALIDA%' then raise; end if; end;
    end if;
    v_pago := public.registrar_pago_directo_reserva(r.id, r.monto_total, r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf', v_hash,
                'f2290000-0000-4000-8000-000000000001', case when i = 1 then 'REF-123456' else null end);
    perform set_config('app.p' || i, v_pago::text, true);
  end loop;
end $$;
reset role;
insert into t_r select '07b la aceptación guarda solo datos enmascarados', destino::text like '%••••2233%' and destino::text not like '%v1.%', 'destino' from public.aceptacion_info_pago_directo where reserva_id = current_setting('app.r1')::uuid;
insert into t_r select '07 medio y referencia quedan registrados', medio_tipo = 'NEQUI' and medio_mascara = '••••2233' and referencia_transaccion = 'REF-123456',
  coalesce(medio_tipo, 'null') from public.pago_reserva where id = current_setting('app.p1')::uuid;
insert into t_r select '08 el comprobante NO confirma la cita (sigue pendiente de verificación)', r.estado = 'PENDIENTE_PAGO' and p.estado = 'REPORTADO',
  r.estado || '/' || p.estado from public.reserva r join public.pago_reserva p on p.reserva_id = r.id where r.id = current_setting('app.r1')::uuid;
insert into t_r select '09 el POS no descuenta un pago solo REPORTADO', public._anticipo_descontado_reserva(current_setting('app.r1')::uuid) = 0,
  public._anticipo_descontado_reserva(current_setting('app.r1')::uuid)::text;
insert into t_r select '10 vista: AWAITING_CONFIRMATION', estado_directo = 'AWAITING_CONFIRMATION', estado_directo
  from public.pago_directo_estado where reserva_id = current_setting('app.r1')::uuid;

-- ── 3. Quién puede verificar ───────────────────────────────────────────────────────────────────
-- Cliente, barbero y dueño de otro negocio: no.
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
insert into t_r select '11 cliente no verifica', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p1'))), '') like '%NO_AUTORIZADO%', 'cliente';
select pg_temp.como('a2290000-0000-4000-8000-000000000005');
insert into t_r select '12 barbero no verifica', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p1'))), '') like '%NO_AUTORIZADO%', 'barbero';
select pg_temp.como('a2290000-0000-4000-8000-000000000008');
insert into t_r select '13 dueño de otro negocio no verifica', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p1'))), '') like '%NO_AUTORIZADO%', 'otro dueño';
-- Guardian de la sede A: sí en la A, no en la B.
select pg_temp.como('a2290000-0000-4000-8000-000000000003');
insert into t_r select '14 guardian no verifica pagos de otra sede', coalesce(pg_temp.intentar(format('select public.verificar_pago_reserva(%L)', current_setting('app.p2'))), '') like '%NO_AUTORIZADO%', 'sede B';
select public.verificar_pago_reserva(current_setting('app.p1')::uuid);
-- Administrador (negocio completo): verifica en la sede B.
select pg_temp.como('a2290000-0000-4000-8000-000000000002');
select public.verificar_pago_reserva(current_setting('app.p2')::uuid);
reset role;
insert into t_r select '15 guardian verificó su sede: rol y sede registrados', p.estado = 'VERIFICADO' and p.revisado_rol = 'GUARDIAN' and p.revisado_sede_id = 'c2290000-0000-4000-8000-00000000000a'
  and p.monto_confirmado = p.monto_reportado and r.estado = 'CONFIRMADA', p.revisado_rol || '/' || r.estado
  from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p1')::uuid;
insert into t_r select '16 admin verificó la sede B: rol ADMIN', p.estado = 'VERIFICADO' and p.revisado_rol = 'ADMIN' and p.revisado_sede_id = 'c2290000-0000-4000-8000-00000000000b', p.revisado_rol
  from public.pago_reserva p where p.id = current_setting('app.p2')::uuid;
insert into t_r select '17 auditoría guarda rol y sede', count(*) = 2, count(*)::text
  from public.evento_auditoria where accion = 'PAGO_DIRECTO_VERIFICADO' and payload_despues ->> 'rol' in ('GUARDIAN', 'ADMIN') and payload_despues ->> 'sede_id' is not null
   and entidad_id in (current_setting('app.p1')::uuid, current_setting('app.p2')::uuid);
insert into t_r select '18 el POS sí descuenta un pago VERIFICADO', public._anticipo_descontado_reserva(current_setting('app.r1')::uuid) > 0,
  public._anticipo_descontado_reserva(current_setting('app.r1')::uuid)::text;

-- ── 4. Rechazar con motivo; revocar corta de inmediato ──────────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000001');   -- dueño revoca al guardian
select public.vinculo_fijar_permiso_pagos('d2290000-0000-4000-8000-000000000003', false);
select pg_temp.como('a2290000-0000-4000-8000-000000000003');
insert into t_r select '19 revocar retira la capacidad al instante', coalesce(pg_temp.intentar(format('select public.anular_cita_por_pago_invalido(%L, %L)', current_setting('app.r3'), 'Comprobante no corresponde al valor')), '') like '%NO_AUTORIZADO%', 'guardian sin permiso';
select pg_temp.como('a2290000-0000-4000-8000-000000000002');   -- admin rechaza, motivo obligatorio
insert into t_r select '20 rechazo exige motivo', coalesce(pg_temp.intentar(format('select public.anular_cita_por_pago_invalido(%L, %L)', current_setting('app.r3'), 'corto')), '') like '%MOTIVO_OBLIGATORIO%', 'motivo';
select public.anular_cita_por_pago_invalido(current_setting('app.r3')::uuid, 'El dinero no aparece en la cuenta');
reset role;
insert into t_r select '21 rechazo: pago RECHAZADO, cita CANCELADA, rol registrado', p.estado = 'RECHAZADO' and r.estado = 'CANCELADA' and p.revisado_rol = 'ADMIN',
  p.estado || '/' || r.estado from public.pago_reserva p join public.reserva r on r.id = p.reserva_id where p.id = current_setting('app.p3')::uuid;
insert into t_r select '22 vista: REJECTED', estado_directo = 'REJECTED', estado_directo from public.pago_directo_estado where reserva_id = current_setting('app.r3')::uuid;

-- ── 5. El permiso se apaga solo si el vínculo se suspende ───────────────────────────────────────
update public.vinculo_staff_negocio set estado = 'SUSPENDIDO' where id = 'd2290000-0000-4000-8000-000000000002';
insert into t_r select '23 suspender apaga el permiso', not puede_verificar_pagos_directos, estado::text from public.vinculo_staff_negocio where id = 'd2290000-0000-4000-8000-000000000002';

-- ── 6. Datos de cuenta: aislamiento por negocio y por rol ───────────────────────────────────────
set local role authenticated;
select pg_temp.como('a2290000-0000-4000-8000-000000000001');
insert into t_r select '24 dueño ve solo sus medios', count(*) = 1, count(*)::text from public.negocio_medio_pago;
select pg_temp.como('a2290000-0000-4000-8000-000000000008');
insert into t_r select '25 otro dueño ve solo los suyos', count(*) = 1 and bool_and(negocio_id = 'b2290000-0000-4000-8000-00000000000b'), count(*)::text from public.negocio_medio_pago;
select pg_temp.como('a2290000-0000-4000-8000-000000000005');
insert into t_r select '26 barbero no ve medios de pago', count(*) = 0, count(*)::text from public.negocio_medio_pago;
select pg_temp.como('a2290000-0000-4000-8000-000000000006');
insert into t_r select '27 cliente no lee la tabla de medios', count(*) = 0, count(*)::text from public.negocio_medio_pago;
insert into t_r select '28 cliente recibe los medios (cifrados) de su reserva', (public.medios_pago_para_reserva(current_setting('app.r4')::uuid) -> 'medios' -> 0 ->> 'identificador_cifrado') = 'v1.aaaa.bbbb.cccc', 'cifrado';
select pg_temp.como('a2290000-0000-4000-8000-000000000007');
insert into t_r select '29 otro cliente no recibe medios de una reserva ajena', coalesce(pg_temp.intentar(format('select public.medios_pago_para_reserva(%L)', current_setting('app.r4'))), '') like '%RESERVA_NO_ENCONTRADA%', 'ajena';
select pg_temp.como('a2290000-0000-4000-8000-000000000001');
insert into t_r select '30 un medio de otro negocio no se puede escribir', pg_temp.intentar($$insert into public.negocio_medio_pago (negocio_id, tipo, activo, identificador_cifrado) values ('b2290000-0000-4000-8000-00000000000b', 'DAVIPLATA', false, 'v1.a.b.c')$$) is not null, 'rls';
insert into t_r select '31 no se activa un medio incompleto', coalesce(pg_temp.intentar($$insert into public.negocio_medio_pago (negocio_id, tipo, activo) values ('b2290000-0000-4000-8000-00000000000a', 'DAVIPLATA', true)$$), '') like '%medio_pago_activo_completo%', 'incompleto';
insert into t_r select '32 el dato sensible debe venir cifrado', coalesce(pg_temp.intentar($$insert into public.negocio_medio_pago (negocio_id, tipo, activo, identificador_cifrado) values ('b2290000-0000-4000-8000-00000000000a', 'LLAVE', false, '3001112233')$$), '') like '%medio_pago_cifrado_formato%', 'texto plano rechazado';
reset role;

-- ── 7. Mercado Pago ya no puede iniciar cobros ──────────────────────────────────────────────────
insert into t_r select '33 pago nuevo con MERCADOPAGO bloqueado', coalesce(pg_temp.intentar($$insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('b2290000-0000-4000-8000-00000000000a', 'SUSCRIPCION', 1000, 'PENDIENTE', 'MERCADOPAGO')$$), '') like '%MERCADOPAGO_RETIRADO%', 'MERCADOPAGO';
insert into t_r select '34 pago nuevo con MERCADO_PAGO bloqueado', coalesce(pg_temp.intentar($$insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('b2290000-0000-4000-8000-00000000000a', 'SUSCRIPCION', 1000, 'PENDIENTE', 'MERCADO_PAGO')$$), '') like '%MERCADOPAGO_RETIRADO%', 'MERCADO_PAGO';
insert into t_r select '35 Bold sigue pudiendo crear pagos', pg_temp.intentar($$insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno) values ('b2290000-0000-4000-8000-00000000000a', 'SUSCRIPCION', 1000, 'PENDIENTE', 'BOLD', 'SANDBOX')$$) is null, 'BOLD';

-- ── Resultado ───────────────────────────────────────────────────────────────────────────────────
do $$
declare f record; n_fallas int := 0;
begin
  for f in select * from t_r order by n loop
    raise notice '% %: % (%)', case when f.ok then 'OK   ' else 'FALLA' end, f.n, f.ok, f.detalle;
    if not f.ok then n_fallas := n_fallas + 1; end if;
  end loop;
  if n_fallas > 0 then raise exception '% prueba(s) fallaron', n_fallas; end if;
  raise notice 'TODAS LAS PRUEBAS DE 229 PASARON (%)', (select count(*) from t_r);
end $$;
rollback;
