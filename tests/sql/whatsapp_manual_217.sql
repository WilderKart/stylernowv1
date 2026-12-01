-- Prueba de 217 (WhatsApp manual): registro de contactos y plantillas, con aislamiento entre negocios. Termina en ROLLBACK.
-- Corre contra la base de PRUEBAS AISLADA (stylernow-cierre, con la semilla de negocios A y B):
--   docker exec -i supabase_db_stylernow-cierre psql -U postgres -d postgres -v ON_ERROR_STOP=1 < tests/sql/whatsapp_manual_217.sql
begin;

-- Línea base de saldos y consumos (para demostrar al final que el flujo manual no los toca).
create temp table _base_217 as select
  (select count(*) from public.whatsapp_consumo) wa_consumo,
  (select coalesce(sum(cantidad_disponible),0) from public.whatsapp_conversacion_lote) wa_saldo,
  (select count(*) from public.whatsapp_mensaje) wa_mensajes,
  (select count(*) from public.whatsapp_compra_recarga) wa_recargas,
  (select count(*) from public.credito_ia_consumo) ia_consumo,
  (select coalesce(sum(cantidad_disponible),0) from public.credito_ia_lote) ia_saldo;

create or replace function pg_temp.como(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

-- Actores de la semilla (negocio B es el objetivo; el A es «ajeno»).
-- dueno-b b1 · pro-b1 b2 (profesional de la cita 4b0) · cliente-b b3 · guardian-b b4 · dueno-a a1 · pro-a1 a4 · cliente-a a3 · intruso c9
-- reserva 4b0: con profesional b2 · reserva 4b1: sin profesional

-- ── 1. El dueño registra; repetir el mismo contacto el mismo día NO duplica ──
select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
declare id1 uuid; id2 uuid; id3 uuid; n int;
begin
  id1 := public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'RECORDATORIO', 'CONTACTO_REALIZADO');
  id2 := public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'RECORDATORIO', 'CLIENTE_RESPONDIO');
  if id1 <> id2 then raise exception 'FALLA 1a: el mismo contacto el mismo día creó otra fila'; end if;
  select count(*) into n from public.contacto_cliente_manual where reserva_id = '00000000-0000-0000-0006-0000000004b0';
  if n <> 1 then raise exception 'FALLA 1b: esperaba 1 fila, hay %', n; end if;
  if (select estado from public.contacto_cliente_manual where id = id1) <> 'CLIENTE_RESPONDIO' then raise exception 'FALLA 1c: no actualizó el estado'; end if;
  if (select registrado_por from public.contacto_cliente_manual where id = id1) <> '00000000-0000-0000-0006-0000000000b1' then raise exception 'FALLA 1d: quién registró'; end if;
  -- otro motivo sobre la misma reserva = otro registro
  id3 := public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'CONFIRMACION', 'NO_SE_PUDO_CONTACTAR');
  if id3 = id1 then raise exception 'FALLA 1e: motivos distintos deben ser registros distintos'; end if;
  -- el negocio y el cliente salen de la reserva, no del navegador
  if (select negocio_id from public.contacto_cliente_manual where id = id1) <> '00000000-0000-0000-0006-0000000001b0' then raise exception 'FALLA 1f: negocio'; end if;
  if (select cliente_id from public.contacto_cliente_manual where id = id1) <> '00000000-0000-0000-0006-0000000000b3' then raise exception 'FALLA 1g: cliente'; end if;
  raise notice 'OK 1: registro idempotente por día, motivo y reserva; negocio/cliente derivados de la reserva';
end $$;
reset role;

-- ── 2. La acción queda en auditoría con actor y negocio ─────────────────────
do $$
begin
  if not exists (select 1 from public.evento_auditoria e join public.contacto_cliente_manual c on c.id = e.entidad_id
                  where e.entidad_tipo = 'contacto_cliente_manual' and e.accion = 'CONTACTO_MANUAL_REGISTRADO'
                    and e.negocio_id = '00000000-0000-0000-0006-0000000001b0' and e.actor_id = '00000000-0000-0000-0006-0000000000b1') then
    raise exception 'FALLA 2: no quedó auditoría con actor y negocio';
  end if;
  raise notice 'OK 2: auditoría del registro';
end $$;

-- ── 3. Escritura directa a la tabla: denegada para authenticated y anon ─────
select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
begin
  begin
    insert into public.contacto_cliente_manual (negocio_id, cliente_id, motivo, estado, registrado_por)
    values ('00000000-0000-0000-0006-0000000001b0', '00000000-0000-0000-0006-0000000000b3', 'SEGUIMIENTO', 'CONTACTO_REALIZADO', '00000000-0000-0000-0006-0000000000b1');
    raise exception 'FALLA 3a: el dueño insertó directo';
  exception when insufficient_privilege then null; end;
  begin update public.contacto_cliente_manual set estado = 'PENDIENTE'; raise exception 'FALLA 3b: UPDATE directo'; exception when insufficient_privilege then null; end;
  begin delete from public.contacto_cliente_manual; raise exception 'FALLA 3c: DELETE directo'; exception when insufficient_privilege then null; end;
  begin
    insert into public.plantilla_whatsapp_manual (negocio_id, tipo, cuerpo) values ('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'hola hola');
    raise exception 'FALLA 3d: insertó plantilla directo';
  exception when insufficient_privilege then null; end;
  raise notice 'OK 3: sin INSERT/UPDATE/DELETE directo (solo por función)';
end $$;
reset role;
set local role anon;
do $$
begin
  begin perform 1 from public.contacto_cliente_manual; raise exception 'FALLA 3e: anon lee la tabla'; exception when insufficient_privilege then null; end;
  begin perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'RECORDATORIO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 3f: anon ejecuta la función'; exception when insufficient_privilege then null; end;
  begin perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'hola hola'); raise exception 'FALLA 3g: anon guarda plantilla'; exception when insufficient_privilege then null; end;
  raise notice 'OK 3b: anon sin acceso';
end $$;
reset role;

-- ── 4. Aislamiento: actores AJENOS al negocio B no pueden registrar ni leer ──
do $$
declare quien uuid; nombre text; n int; r text;
begin
  for quien, nombre in select * from (values
    ('00000000-0000-0000-0006-0000000000a1'::uuid, 'dueno-a'), ('00000000-0000-0000-0006-0000000000a4'::uuid, 'pro-a1'),
    ('00000000-0000-0000-0006-0000000000a3'::uuid, 'cliente-a'), ('00000000-0000-0000-0006-0000000000c9'::uuid, 'intruso'),
    ('00000000-0000-0000-0006-0000000000b3'::uuid, 'cliente-b (el propio cliente)')) v loop
    perform pg_temp.como(quien);
    begin
      perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'RECORDATORIO', 'CONTACTO_REALIZADO');
      raise exception 'FALLA 4a: % registró un contacto de otro negocio', nombre;
    exception when others then
      get stacked diagnostics r = message_text;
      if r not like '%NO_AUTORIZADO%' then raise exception 'FALLA 4a: % obtuvo «%» en vez de NO_AUTORIZADO', nombre, r; end if;
    end;
    begin
      perform public.whatsapp_manual_registrar_contacto(null, '00000000-0000-0000-0006-0000000000b3', '00000000-0000-0000-0006-0000000001b0', 'SEGUIMIENTO', 'CONTACTO_REALIZADO');
      raise exception 'FALLA 4b: % registró un contacto de cliente ajeno', nombre;
    exception when others then
      get stacked diagnostics r = message_text;
      if r not like '%NO_AUTORIZADO%' then raise exception 'FALLA 4b: % obtuvo «%»', nombre, r; end if;
    end;
    select count(*) into n from public.contacto_cliente_manual;
    if n <> 0 then raise exception 'FALLA 4c: % ve % registros de otro negocio', nombre, n; end if;
    reset role;
  end loop;
  raise notice 'OK 4: negocio A, intrusos y el propio cliente no registran ni ven nada del negocio B';
end $$;

-- ── 5. Profesional: solo sus propias citas; guardián: su sede ───────────────
select pg_temp.como('00000000-0000-0000-0006-0000000000b2');   -- pro-b1, asignado a 4b0
do $$
declare r text; n int;
begin
  perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'SOLICITAR_CONFIRMACION', 'CONTACTO_REALIZADO');
  begin
    perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b1', null, null, 'RECORDATORIO', 'CONTACTO_REALIZADO');
    raise exception 'FALLA 5a: el profesional registró una cita que no es suya';
  exception when others then get stacked diagnostics r = message_text; if r not like '%NO_AUTORIZADO%' then raise exception 'FALLA 5a: %', r; end if; end;
  begin
    perform public.whatsapp_manual_registrar_contacto(null, '00000000-0000-0000-0006-0000000000b3', '00000000-0000-0000-0006-0000000001b0', 'SEGUIMIENTO', 'CONTACTO_REALIZADO');
    raise exception 'FALLA 5b: el profesional registró un contacto sin cita';
  exception when others then get stacked diagnostics r = message_text; if r not like '%NO_AUTORIZADO%' then raise exception 'FALLA 5b: %', r; end if; end;
  select count(*) into n from public.contacto_cliente_manual where reserva_id <> '00000000-0000-0000-0006-0000000004b0';
  if n <> 0 then raise exception 'FALLA 5c: el profesional ve contactos de citas que no son suyas'; end if;
  raise notice 'OK 5: el profesional solo opera y ve sus propias citas';
end $$;
reset role;

select pg_temp.como('00000000-0000-0000-0006-0000000000b4');   -- guardian-b
do $$
begin
  perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b1', null, null, 'RECORDATORIO', 'NO_SE_PUDO_CONTACTAR');
  perform public.whatsapp_manual_registrar_contacto(null, '00000000-0000-0000-0006-0000000000b3', '00000000-0000-0000-0006-0000000001b0', 'AGRADECIMIENTO', 'CONTACTO_REALIZADO');
  raise notice 'OK 6: el guardián registra en su sede';
end $$;
reset role;

-- ── 7. Validaciones y contacto sin reserva ──────────────────────────────────
select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
declare r text; v uuid;
begin
  begin perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'INVENTADO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 7a'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 7a: %', r; end if; end;
  begin perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', null, null, 'RECORDATORIO', 'ENVIADO'); raise exception 'FALLA 7b: aceptó «ENVIADO»'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 7b: %', r; end if; end;
  begin perform public.whatsapp_manual_registrar_contacto('00000000-0000-0000-0006-0000000004b0', '00000000-0000-0000-0006-0000000000a3', null, 'RECORDATORIO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 7c: cliente distinto al de la reserva'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 7c: %', r; end if; end;
  begin perform public.whatsapp_manual_registrar_contacto('11111111-1111-4111-8111-111111111111', null, null, 'RECORDATORIO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 7d'; exception when others then get stacked diagnostics r = message_text; if r not like '%RESERVA_NO_ENCONTRADA%' then raise exception 'FALLA 7d: %', r; end if; end;
  -- contacto desde la ficha del cliente: ok para un cliente del negocio; error para uno que no lo es
  v := public.whatsapp_manual_registrar_contacto(null, '00000000-0000-0000-0006-0000000000b3', '00000000-0000-0000-0006-0000000001b0', 'SEGUIMIENTO', 'CONTACTO_REALIZADO');
  if v is null then raise exception 'FALLA 7e'; end if;
  begin perform public.whatsapp_manual_registrar_contacto(null, '00000000-0000-0000-0006-0000000000a3', '00000000-0000-0000-0006-0000000001b0', 'SEGUIMIENTO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 7f: cliente que no es de este negocio'; exception when others then get stacked diagnostics r = message_text; if r not like '%CLIENTE_NO_ENCONTRADO%' then raise exception 'FALLA 7f: %', r; end if; end;
  begin perform public.whatsapp_manual_registrar_contacto(null, null, '00000000-0000-0000-0006-0000000001b0', 'SEGUIMIENTO', 'CONTACTO_REALIZADO'); raise exception 'FALLA 7g'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 7g: %', r; end if; end;
  raise notice 'OK 7: validaciones (motivo, estado «ENVIADO» rechazado, cliente, reserva inexistente, ficha de cliente)';
end $$;
reset role;

-- ── 8. Plantillas: solo el dueño escribe; aislamiento de lectura ────────────
-- Editar plantillas es configuración: exige suscripción operativa. En la semilla el negocio B tiene el ciclo vencido (restringido).
select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
declare r text;
begin
  begin perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'Hola {cliente}, te esperamos'); raise exception 'FALLA 8-: editó plantilla con suscripción restringida';
  exception when others then get stacked diagnostics r = message_text; if r not like '%SUSCRIPCION_RESTRINGIDA%' then raise exception 'FALLA 8-: obtuvo «%»', r; end if; end;
  raise notice 'OK 7b: plantillas bloqueadas con suscripción restringida (los contactos manuales sí funcionan)';
end $$;
reset role;
update public.suscripcion set activacion_manual = true where negocio_id = '00000000-0000-0000-0006-0000000001b0';   -- se revierte con el ROLLBACK
select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
declare r text; n int;
begin
  perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'Hola {cliente}, te esperamos en {negocio} el {fecha} a las {hora}.');
  select count(*) into n from public.plantilla_whatsapp_manual; if n <> 1 then raise exception 'FALLA 8a: %', n; end if;
  begin perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'Hola {cliente} {inventada}'); raise exception 'FALLA 8b'; exception when others then get stacked diagnostics r = message_text; if r not like '%VARIABLE_NO_VALIDA%' then raise exception 'FALLA 8b: %', r; end if; end;
  begin perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'hi'); raise exception 'FALLA 8c'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 8c: %', r; end if; end;
  begin perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'NO_EXISTE', 'hola hola hola'); raise exception 'FALLA 8d'; exception when others then get stacked diagnostics r = message_text; if r not like '%DATOS_INVALIDOS%' then raise exception 'FALLA 8d: %', r; end if; end;
  raise notice 'OK 8: el dueño guarda su plantilla y se validan variables, largo y tipo';
end $$;
reset role;

do $$
declare quien uuid; nombre text; n int; r text; debe_ver int;
begin
  for quien, nombre, debe_ver in select * from (values
    ('00000000-0000-0000-0006-0000000000a1'::uuid, 'dueno-a', 0), ('00000000-0000-0000-0006-0000000000c9'::uuid, 'intruso', 0),
    ('00000000-0000-0000-0006-0000000000b3'::uuid, 'cliente-b', 0), ('00000000-0000-0000-0006-0000000000b2'::uuid, 'pro-b1 (staff de B puede leerla para usarla)', 1)) v loop
    perform pg_temp.como(quien);
    select count(*) into n from public.plantilla_whatsapp_manual;
    if n <> debe_ver then raise exception 'FALLA 8e: % ve % plantillas (esperaba %)', nombre, n, debe_ver; end if;
    begin
      perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', 'Mensaje malicioso para otro negocio');
      raise exception 'FALLA 8f: % editó la plantilla de otro negocio', nombre;
    exception when others then get stacked diagnostics r = message_text; if r not like '%NO_AUTORIZADO%' then raise exception 'FALLA 8f: % obtuvo «%»', nombre, r; end if; end;
    reset role;
  end loop;
  raise notice 'OK 9: la plantilla no se ve ni se edita desde otro negocio; el staff la lee pero no la edita';
end $$;

select pg_temp.como('00000000-0000-0000-0006-0000000000b1');
do $$
begin
  perform public.whatsapp_manual_guardar_plantilla('00000000-0000-0000-0006-0000000001b0', 'RECORDATORIO', null);   -- restablecer
  if (select count(*) from public.plantilla_whatsapp_manual) <> 0 then raise exception 'FALLA 10: no restableció'; end if;
  raise notice 'OK 10: restablecer a la plantilla por defecto';
end $$;
reset role;

-- ── 11. Nada de esto toca saldos, créditos ni el módulo de API ──────────────
do $$
declare b record;
begin
  select * into b from _base_217;
  if b.wa_consumo <> (select count(*) from public.whatsapp_consumo) then raise exception 'FALLA 11a: cambió whatsapp_consumo'; end if;
  if b.wa_saldo <> (select coalesce(sum(cantidad_disponible),0) from public.whatsapp_conversacion_lote) then raise exception 'FALLA 11b: cambió el saldo de WhatsApp'; end if;
  if b.wa_mensajes <> (select count(*) from public.whatsapp_mensaje) then raise exception 'FALLA 11c: se creó un whatsapp_mensaje'; end if;
  if b.wa_recargas <> (select count(*) from public.whatsapp_compra_recarga) then raise exception 'FALLA 11d: se creó una recarga'; end if;
  if b.ia_consumo <> (select count(*) from public.credito_ia_consumo) then raise exception 'FALLA 11e: cambió el consumo de IA'; end if;
  if b.ia_saldo <> (select coalesce(sum(cantidad_disponible),0) from public.credito_ia_lote) then raise exception 'FALLA 11f: cambió el saldo de IA'; end if;
  raise notice 'OK 11: sin consumo de saldo (el flujo manual no escribe en whatsapp_* ni credito_ia_*)';
end $$;

do $$ begin raise notice 'TODAS LAS PRUEBAS DE WHATSAPP MANUAL (217) PASARON'; end $$;
rollback;
