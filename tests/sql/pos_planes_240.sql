-- Pruebas de la migración 240 (caja básica vs POS completo, pagos mixtos, devoluciones). SOLO base LOCAL:
--   (echo "begin;"; cat supabase/migrations/240_pos_capacidades_pagos_mixtos_devoluciones.sql; cat tests/sql/pos_planes_240.sql) | docker exec -i supabase_db_sn-bold psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
-- Todo ocurre dentro de una transacción que termina en ROLLBACK: no deja datos ni la migración.
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
create function public._t_err(q text) returns text language plpgsql as $f$ begin execute q; return 'SIN_ERROR'; exception when others then return coalesce(nullif(sqlerrm,''), sqlstate); end $f$;
create function public._t_rechaza(e text, q text, esp text) returns void language plpgsql as $f$ declare r text := public._t_err(q); begin if position(esp in r) = 0 then raise exception 'FALLA %: esperaba «%», obtuvo «%»', e, esp, left(r,200); end if; end $f$;
create function public._t_igual(e text, o anyelement, esp anyelement) returns void language plpgsql as $f$ begin if o is distinct from esp then raise exception 'FALLA %: esperaba %, obtuvo %', e, esp, o; end if; end $f$;
create function public._t_como(uid text) returns void language plpgsql as $f$ begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); end $f$;
create function public._t_yo() returns void language plpgsql as $f$ begin perform set_config('request.jwt.claims', '', true); perform set_config('role', 'postgres', true); end $f$;

update public.perfil set es_supersu = false where es_supersu;
insert into auth.users (id, email, aud, role, email_confirmed_at)
select ('00000000-0000-0000-0240-0000000000' || x.k)::uuid, 'p240-' || x.n || '@test.local', 'authenticated', 'authenticated', now()
from (values ('a1','duenoe'),('b1','barbero'),('c1','cliente'),('d1','duenos'),('e1','intruso')) x(k,n);
insert into public.perfil (id, nombre, email)
select ('00000000-0000-0000-0240-0000000000' || x.k)::uuid, 'P240 ' || x.n, 'p240-' || x.n || '@test.local'
from (values ('a1','duenoe'),('b1','barbero'),('c1','cliente'),('d1','duenos'),('e1','intruso')) x(k,n)
on conflict (id) do update set email = excluded.email;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, estado, plan_codigo) values
 ('00000000-0000-0000-0240-0000000001a0','00000000-0000-0000-0240-0000000000a1','P240 E','p240-e','Cali','CO','ACTIVO','ESSENTIAL'),
 ('00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000000d1','P240 S','p240-s','Cali','CO','ACTIVO','STUDIO');
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, es_principal) values
 ('00000000-0000-0000-0240-0000000002a0','00000000-0000-0000-0240-0000000001a0','Sede E','Cra 1','Cali',true),
 ('00000000-0000-0000-0240-0000000002b0','00000000-0000-0000-0240-0000000001b0','Sede S','Cra 1','Cali',true);
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
 ('00000000-0000-0000-0240-0000000001a0','ESSENTIAL','ACTIVA', now() + interval '20 days','CO'),
 ('00000000-0000-0000-0240-0000000001b0','STUDIO','ACTIVA', now() + interval '20 days','CO');
insert into public.staff (usuario_id, nombre) values ('00000000-0000-0000-0240-0000000000b1','P240 barbero') on conflict (usuario_id) do nothing;
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
 ('00000000-0000-0000-0240-0000000004a1','00000000-0000-0000-0240-0000000001a0','Corte E',30,50000,'ACTIVO'),
 ('00000000-0000-0000-0240-0000000004b1','00000000-0000-0000-0240-0000000001b0','Corte S',30,50000,'ACTIVO');
insert into public.producto (id, negocio_id, nombre, precio, estado) values
 ('00000000-0000-0000-0240-0000000005a1','00000000-0000-0000-0240-0000000001a0','Cera E',20000,'ACTIVO'),
 ('00000000-0000-0000-0240-0000000005b1','00000000-0000-0000-0240-0000000001b0','Cera S',20000,'ACTIVO');
insert into public.producto_stock (negocio_id, producto_id, sede_id, stock_actual, stock_minimo) values
 ('00000000-0000-0000-0240-0000000001a0','00000000-0000-0000-0240-0000000005a1','00000000-0000-0000-0240-0000000002a0',10,0),
 ('00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000005b1','00000000-0000-0000-0240-0000000002b0',10,0);
-- Reservas EN_CURSO de hoy: E1 (esencial, sin productos), E2 (esencial, intenta producto), S1..S4 (studio)
insert into public.reserva (id, cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena)
select ('00000000-0000-0000-0240-00000000' || x.k)::uuid, '00000000-0000-0000-0240-0000000000c1', x.neg::uuid, x.sede::uuid, '00000000-0000-0000-0240-0000000000b1', now() - (x.h * interval '1 hour'), now() - (x.h * interval '1 hour') + interval '30 minutes', 'EN_CURSO', 50000, 0
from (values
 ('0e01','00000000-0000-0000-0240-0000000001a0','00000000-0000-0000-0240-0000000002a0',1),
 ('0e02','00000000-0000-0000-0240-0000000001a0','00000000-0000-0000-0240-0000000002a0',2),
 ('0e03','00000000-0000-0000-0240-0000000001a0','00000000-0000-0000-0240-0000000002a0',3),
 ('0501','00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000002b0',4),
 ('0502','00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000002b0',5),
 ('0503','00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000002b0',6),
 ('0504','00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000002b0',7)) x(k,neg,sede,h);
insert into public.reserva_servicio (reserva_id, servicio_id, precio_congelado_unitario)
select r.id, case when r.negocio_id = '00000000-0000-0000-0240-0000000001a0' then '00000000-0000-0000-0240-0000000004a1'::uuid else '00000000-0000-0000-0240-0000000004b1'::uuid end, 50000
from public.reserva r where r.id::text like '00000000-0000-0000-0240-00000000%';
select public._t_yo();

-- 1 · Capacidades sembradas
do $$ begin
  perform public._t_igual('essential sin pos_completo', public._plan_incluye('00000000-0000-0000-0240-0000000001a0','pos_completo'), false);
  perform public._t_igual('studio con pos_completo', public._plan_incluye('00000000-0000-0000-0240-0000000001b0','pos_completo'), true);
  perform public._t_igual('essential sin pagos mixtos', public._plan_incluye('00000000-0000-0000-0240-0000000001a0','pagos_mixtos'), false);
  perform public._t_igual('essential sin devoluciones', public._plan_incluye('00000000-0000-0000-0240-0000000001a0','devoluciones_pos'), false);
  raise notice 'OK 240-1 capacidades';
end $$;

-- 2 · Essential: caja básica y propina sí; productos, pagos mixtos, devoluciones y puntos no (control en el servidor)
select public._t_como('00000000-0000-0000-0240-0000000000a1');
do $$ begin
  perform public._t_rechaza('essential no vende productos', $q$select public.completar_venta_pos('00000000-0000-0000-0240-000000000e02', '[{"producto_id":"00000000-0000-0000-0240-0000000005a1","cantidad":1}]'::jsonb, 'EFECTIVO', 0, 'EFECTIVO', 0)$q$, 'PLAN_NO_INCLUYE_POS_COMPLETO');
  perform public._t_rechaza('essential no canjea puntos', $q$select public.completar_venta_pos('00000000-0000-0000-0240-000000000e02', '[]'::jsonb, 'EFECTIVO', 0, 'EFECTIVO', 100)$q$, 'PLAN_NO_INCLUYE_PUNTOS');
  perform public._t_rechaza('essential no hace pagos mixtos', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000e02', '[]'::jsonb, '[{"medio":"EFECTIVO","monto":30000},{"medio":"DATAFONO_PROPIO","monto":20000}]'::jsonb)$q$, 'PLAN_NO_INCLUYE_PAGOS_MIXTOS');
  perform public._t_rechaza('essential no devuelve', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000e02','TOTAL',50000,'EFECTIVO','Motivo de prueba','[]'::jsonb,'clave-e-0001')$q$, 'PLAN_NO_INCLUYE_DEVOLUCIONES');
  -- el stock no se movió por el intento rechazado
  perform public._t_igual('stock intacto en essential', (select stock_actual from public.producto_stock where producto_id='00000000-0000-0000-0240-0000000005a1'), 10);
  raise notice 'OK 240-2 bloqueos de essential';
end $$;
-- Caja básica con propina: permitido
do $$ declare r jsonb; begin
  r := public.completar_venta_pos('00000000-0000-0000-0240-000000000e01', '[]'::jsonb, 'EFECTIVO', 5000, 'EFECTIVO', 0);
  perform public._t_igual('essential cobra con propina', (r->>'propina')::numeric, 5000::numeric);
  perform public._t_igual('essential saldo cobrado', (r->>'saldo_cobrado')::numeric, 50000::numeric);
  raise notice 'OK 240-3 caja básica con propina';
end $$;
select public._t_yo();

-- 4 · Studio: venta de productos con descuento de stock
select public._t_como('00000000-0000-0000-0240-0000000000d1');
do $$ declare r jsonb; begin
  r := public.completar_venta_pos('00000000-0000-0000-0240-000000000501', '[{"producto_id":"00000000-0000-0000-0240-0000000005b1","cantidad":2}]'::jsonb, 'EFECTIVO', 0, 'EFECTIVO', 0);
  perform public._t_igual('studio vende productos: saldo = servicio + productos', (r->>'saldo_cobrado')::numeric, 90000::numeric);
  perform public._t_igual('stock descontado al confirmar', (select stock_actual from public.producto_stock where producto_id='00000000-0000-0000-0240-0000000005b1'), 8);
  raise notice 'OK 240-4 studio vende y descuenta stock';
end $$;

-- 5 · Pagos mixtos
do $$ declare r jsonb; begin
  perform public._t_rechaza('no cuadra por exceso', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":30000},{"medio":"DATAFONO_PROPIO","monto":20001}]'::jsonb)$q$, 'PAGOS_NO_CUADRAN');
  perform public._t_rechaza('no cuadra por defecto', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":30000},{"medio":"DATAFONO_PROPIO","monto":19999}]'::jsonb)$q$, 'PAGOS_NO_CUADRAN');
  perform public._t_rechaza('importe negativo', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":-5000},{"medio":"DATAFONO_PROPIO","monto":55000}]'::jsonb)$q$, 'MONTO_INVALIDO');
  perform public._t_rechaza('importe cero', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":0},{"medio":"DATAFONO_PROPIO","monto":50000}]'::jsonb)$q$, 'MONTO_INVALIDO');
  perform public._t_rechaza('medio duplicado', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":30000},{"medio":"EFECTIVO","monto":20000}]'::jsonb)$q$, 'PAGO_DUPLICADO');
  perform public._t_rechaza('medio inválido', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"BITCOIN","monto":30000},{"medio":"EFECTIVO","monto":20000}]'::jsonb)$q$, 'METODO_PAGO_INVALIDO');
  perform public._t_rechaza('un solo componente no es mixto', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":50000}]'::jsonb)$q$, 'PAGOS_INVALIDOS');
  -- tras tantos rechazos la reserva sigue sin cobrar y sin pagos (todo revierte)
  perform public._t_igual('reserva sigue EN_CURSO', (select estado::text from public.reserva where id='00000000-0000-0000-0240-000000000502'), 'EN_CURSO');
  perform public._t_igual('sin pagos tras rechazos', (select count(*)::int from public.pago where reserva_id='00000000-0000-0000-0240-000000000502'), 0);
  -- caso bueno: efectivo 30.000 + datáfono 20.000 = 50.000, más propina 5.000
  r := public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":30000},{"medio":"DATAFONO_PROPIO","monto":20000}]'::jsonb, 5000, 'EFECTIVO', 0);
  perform public._t_igual('mixto: dos filas de saldo', (select count(*)::int from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO'), 2);
  perform public._t_igual('mixto: suma exacta', (select sum(monto) from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO'), 50000::numeric);
  perform public._t_igual('mixto: efectivo', (select monto from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO' and pasarela='EFECTIVO'), 30000::numeric);
  perform public._t_igual('mixto: datáfono', (select monto from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO' and pasarela='DATAFONO_PROPIO'), 20000::numeric);
  perform public._t_igual('mixto: mismo grupo', (select count(distinct metadata->>'pago_mixto_id')::int from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO'), 1);
  perform public._t_igual('mixto: reserva completada', (select estado::text from public.reserva where id='00000000-0000-0000-0240-000000000502'), 'COMPLETADA');
  -- repetir sobre la misma reserva no duplica dinero
  perform public._t_rechaza('no se cobra dos veces', $q$select public.completar_venta_pos_mixto('00000000-0000-0000-0240-000000000502','[]'::jsonb,'[{"medio":"EFECTIVO","monto":30000},{"medio":"DATAFONO_PROPIO","monto":20000}]'::jsonb)$q$, 'RESERVA_NO_COMPLETABLE');
  perform public._t_igual('sigue habiendo solo 2 filas de saldo', (select count(*)::int from public.pago where reserva_id='00000000-0000-0000-0240-000000000502' and tipo='SALDO'), 2);
  raise notice 'OK 240-5 pagos mixtos';
end $$;

-- 6 · Devoluciones (sobre la reserva 501: servicio 50.000 + 2 cera 40.000 = 90.000 en efectivo)
do $$ declare r jsonb; r2 jsonb; begin
  perform public._t_rechaza('sin motivo', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',20000,'EFECTIVO','x','[]'::jsonb,'clave-s-0001')$q$, 'MOTIVO_REQUERIDO');
  perform public._t_rechaza('sin clave de idempotencia', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',20000,'EFECTIVO','Cliente devolvió cera','[]'::jsonb,null)$q$, 'CLAVE_IDEMPOTENCIA_REQUERIDA');
  perform public._t_rechaza('excede lo cobrado', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',90001,'EFECTIVO','Cliente devolvió todo','[]'::jsonb,'clave-s-0002')$q$, 'DEVOLUCION_EXCEDE_COBRADO');
  perform public._t_rechaza('total debe ser el total', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','TOTAL',50000,'EFECTIVO','Cliente devolvió todo','[]'::jsonb,'clave-s-0003')$q$, 'MONTO_TOTAL_NO_COINCIDE');
  perform public._t_rechaza('cantidad mayor a la vendida', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',60000,'EFECTIVO','Cliente devolvió cera','[{"producto_id":"00000000-0000-0000-0240-0000000005b1","cantidad":3}]'::jsonb,'clave-s-0004')$q$, 'CANTIDAD_DEVUELTA_EXCEDE');
  perform public._t_rechaza('reserva no completada', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000503','TOTAL',50000,'EFECTIVO','Cliente devolvió todo','[]'::jsonb,'clave-s-0005')$q$, 'RESERVA_NO_COMPLETADA');
  -- devolución parcial: 1 cera (20.000) con reposición de stock
  r := public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',20000,'EFECTIVO','Cliente devolvió una cera','[{"producto_id":"00000000-0000-0000-0240-0000000005b1","cantidad":1}]'::jsonb,'clave-s-0006');
  perform public._t_igual('devolución registrada', (r->>'repetida')::boolean, false);
  perform public._t_igual('stock repuesto', (select stock_actual from public.producto_stock where producto_id='00000000-0000-0000-0240-0000000005b1'), 9);
  -- reintento con la misma clave: no duplica
  r2 := public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',20000,'EFECTIVO','Cliente devolvió una cera','[{"producto_id":"00000000-0000-0000-0240-0000000005b1","cantidad":1}]'::jsonb,'clave-s-0006');
  perform public._t_igual('reintento marcado como repetido', (r2->>'repetida')::boolean, true);
  perform public._t_igual('una sola devolución', (select count(*)::int from public.venta_devolucion where reserva_id='00000000-0000-0000-0240-000000000501'), 1);
  perform public._t_igual('stock no se repuso dos veces', (select stock_actual from public.producto_stock where producto_id='00000000-0000-0000-0240-0000000005b1'), 9);
  -- no se puede devolver más de lo que queda
  perform public._t_rechaza('segunda cera: queda 1, pero 2 excede', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',40000,'EFECTIVO','Cliente devolvió dos ceras','[{"producto_id":"00000000-0000-0000-0240-0000000005b1","cantidad":2}]'::jsonb,'clave-s-0007')$q$, 'CANTIDAD_DEVUELTA_EXCEDE');
  -- cierre de caja: lo devuelto se descuenta (hoy: 90.000 (501) + 50.000 (502 mixto) + 5.000 propina − 20.000)
  perform public._t_igual('cierre: total neto', (public.cierre_caja_dia('00000000-0000-0000-0240-0000000001b0')->>'total')::numeric, 125000::numeric);
  perform public._t_igual('cierre: devoluciones', (public.cierre_caja_dia('00000000-0000-0000-0240-0000000001b0')->>'devoluciones')::numeric, 20000::numeric);
  -- los pagos confirmados no se tocaron
  perform public._t_igual('pagos confirmados intactos', (select sum(monto) from public.pago where reserva_id='00000000-0000-0000-0240-000000000501' and tipo='SALDO'), 90000::numeric);
  raise notice 'OK 240-6 devoluciones';
end $$;

-- 7 · Registro de devoluciones inmutable, sin escritura directa de la API y aislamiento entre negocios
select public._t_yo();
do $$ begin
  perform public._t_rechaza('devolución no se borra', $q$delete from public.venta_devolucion$q$, 'DEVOLUCION_INMUTABLE');
  perform public._t_rechaza('devolución no se edita', $q$update public.venta_devolucion set monto = 1$q$, 'DEVOLUCION_INMUTABLE');
end $$;
select public._t_como('00000000-0000-0000-0240-0000000000e1');
do $$ begin
  perform public._t_rechaza('intruso no devuelve', $q$select public.registrar_devolucion_pos('00000000-0000-0000-0240-000000000501','PARCIAL',1000,'EFECTIVO','Intento ajeno','[]'::jsonb,'clave-x-0001')$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('intruso no inserta directo', $q$insert into public.venta_devolucion (negocio_id, sede_id, reserva_id, tipo, motivo, monto, medio, clave_idempotencia, actor_id) values ('00000000-0000-0000-0240-0000000001b0','00000000-0000-0000-0240-0000000002b0','00000000-0000-0000-0240-000000000501','PARCIAL','Intento directo',1000,'EFECTIVO','clave-x-0002','00000000-0000-0000-0240-0000000000e1')$q$, 'row-level security');
  perform public._t_igual('intruso no ve devoluciones ajenas', (select count(*)::int from public.venta_devolucion), 0);
  perform public._t_rechaza('intruso no lee capacidades ajenas', $q$select public.capacidades_pos('00000000-0000-0000-0240-0000000001b0')$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('la base interna no está expuesta', $q$select public._completar_venta_pos_base('00000000-0000-0000-0240-000000000504','[]'::jsonb,'EFECTIVO',0,'EFECTIVO',0)$q$, 'permission denied');
  raise notice 'OK 240-7 inmutabilidad y aislamiento';
end $$;
select public._t_como('00000000-0000-0000-0240-0000000000a1');
do $$ begin
  perform public._t_igual('capacidades essential: sin pos completo', (public.capacidades_pos('00000000-0000-0000-0240-0000000001a0')->>'pos_completo')::boolean, false);
  perform public._t_igual('capacidades essential: con propina', (public.capacidades_pos('00000000-0000-0000-0240-0000000001a0')->>'propina')::boolean, true);
  raise notice 'OK 240-8 capacidades visibles';
end $$;
select public._t_yo();
rollback;
