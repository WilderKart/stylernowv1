-- Pruebas de la migración 243 (facturación electrónica por barbería con KIAI). SOLO base LOCAL, transacción con ROLLBACK.
-- Ejecutar con tests/sql/correr_243.sh (aplica 240, 241 y 243 dentro de la misma transacción y luego este archivo).
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
create function public._t_err(q text) returns text language plpgsql as $f$ begin execute q; return 'SIN_ERROR'; exception when others then return coalesce(nullif(sqlerrm,''), sqlstate); end $f$;
create function public._t_rechaza(e text, q text, esp text) returns void language plpgsql as $f$ declare r text := public._t_err(q); begin if position(esp in r) = 0 and not (esp = 'NO_AUTORIZADO' and position('permission denied' in r) > 0) then raise exception 'FALLA %: esperaba «%», obtuvo «%»', e, esp, left(r,220); end if; end $f$;
create function public._t_igual(e text, o anyelement, esp anyelement) returns void language plpgsql as $f$ begin if o is distinct from esp then raise exception 'FALLA %: esperaba %, obtuvo %', e, esp, o; end if; end $f$;
create function public._t_como(uid text) returns void language plpgsql as $f$ begin perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); end $f$;
create function public._t_servicio() returns void language plpgsql as $f$ begin perform set_config('request.jwt.claims', '{"role":"service_role"}', true); perform set_config('role', 'service_role', true); end $f$;
create function public._t_yo() returns void language plpgsql as $f$ begin perform set_config('request.jwt.claims', '', true); perform set_config('role', 'postgres', true); end $f$;

update public.perfil set es_supersu = false where es_supersu;
insert into auth.users (id, email, aud, role, email_confirmed_at)
select ('00000000-0000-0000-0243-0000000000' || x.k)::uuid, 'f243-' || x.n || '@test.local', 'authenticated', 'authenticated', now()
from (values ('a1','duenoa'),('b1','barbero'),('c1','cliente'),('d1','duenob'),('e1','super'),('f1','intruso')) x(k,n);
insert into public.perfil (id, nombre, email)
select ('00000000-0000-0000-0243-0000000000' || x.k)::uuid, 'F243 ' || x.n, 'f243-' || x.n || '@test.local'
from (values ('a1','duenoa'),('b1','barbero'),('c1','cliente'),('d1','duenob'),('e1','super'),('f1','intruso')) x(k,n) on conflict (id) do update set email = excluded.email;
update public.perfil set es_supersu = true where id = '00000000-0000-0000-0243-0000000000e1';
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, estado, plan_codigo) values
 ('00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000000a1','F243 A','f243-a','Cali','CO','ACTIVO','STUDIO'),
 ('00000000-0000-0000-0243-0000000001b0','00000000-0000-0000-0243-0000000000d1','F243 B','f243-b','Cali','CO','ACTIVO','STUDIO');
insert into public.sede (id, negocio_id, nombre, direccion, ciudad, es_principal) values
 ('00000000-0000-0000-0243-0000000002a0','00000000-0000-0000-0243-0000000001a0','Sede A','Cra 1','Cali',true),
 ('00000000-0000-0000-0243-0000000002b0','00000000-0000-0000-0243-0000000001b0','Sede B','Cra 1','Cali',true);
insert into public.suscripcion (negocio_id, plan_codigo, estado, fecha_proximo_cobro, pais_codigo) values
 ('00000000-0000-0000-0243-0000000001a0','STUDIO','ACTIVA', now() + interval '20 days','CO'),
 ('00000000-0000-0000-0243-0000000001b0','STUDIO','ACTIVA', now() + interval '20 days','CO');
insert into public.staff (usuario_id, nombre) values ('00000000-0000-0000-0243-0000000000b1','F243 barbero') on conflict (usuario_id) do nothing;
insert into public.vinculo_staff_negocio (id, staff_id, negocio_id, sede_activa_id, estado, es_guardian, comision_pct, fecha_ingreso, presta_servicios) values
 ('00000000-0000-0000-0243-0000000003a1','00000000-0000-0000-0243-0000000000b1','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0','ACTIVO',false,30,now(),true);
insert into public.servicio (id, negocio_id, nombre, duracion_minutos, precio_base, estado) values
 ('00000000-0000-0000-0243-0000000004a1','00000000-0000-0000-0243-0000000001a0','Corte A',30,50000,'ACTIVO'),
 ('00000000-0000-0000-0243-0000000004b1','00000000-0000-0000-0243-0000000001b0','Corte B',30,50000,'ACTIVO');
insert into public.staff_servicio (staff_id, servicio_id) values ('00000000-0000-0000-0243-0000000000b1','00000000-0000-0000-0243-0000000004a1') on conflict do nothing;
insert into public.reserva (id, cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena)
select ('00000000-0000-0000-0243-00000000' || x.k)::uuid, '00000000-0000-0000-0243-0000000000c1', x.neg::uuid, x.sede::uuid, '00000000-0000-0000-0243-0000000000b1',
       now() - (x.h * interval '1 hour'), now() - (x.h * interval '1 hour') + interval '30 minutes', 'EN_CURSO', 50000, 0
from (values ('0a01','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',1),
             ('0a02','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',2),
             ('0a03','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',3),
             ('0a04','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',4),
             ('0a05','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',5),
             ('0a06','00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0',6),
             ('0b01','00000000-0000-0000-0243-0000000001b0','00000000-0000-0000-0243-0000000002b0',7)) x(k,neg,sede,h);
insert into public.reserva_servicio (reserva_id, servicio_id, precio_congelado_unitario)
select r.id, case when r.negocio_id = '00000000-0000-0000-0243-0000000001a0' then '00000000-0000-0000-0243-0000000004a1'::uuid else '00000000-0000-0000-0243-0000000004b1'::uuid end, 50000
from public.reserva r where r.id::text like '00000000-0000-0000-0243-00000000%';
-- Cobros como lo haría el POS (dueño A y dueño B)
select public._t_como('00000000-0000-0000-0243-0000000000a1');
select count(public.completar_venta_pos(('00000000-0000-0000-0243-00000000' || k)::uuid, '[]'::jsonb, 'EFECTIVO', 3000, 'EFECTIVO', 0)) from (values ('0a01'),('0a02'),('0a03'),('0a04'),('0a05'),('0a06')) x(k);
select public._t_como('00000000-0000-0000-0243-0000000000d1');
select count(public.completar_venta_pos('00000000-0000-0000-0243-000000000b01'::uuid, '[]'::jsonb, 'EFECTIVO', 0, 'EFECTIVO', 0));
select public._t_yo();

-- 1 · Adicional: solicitar no activa; solo el servicio activa, con pago suficiente y una sola vez por referencia
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare r public.fe_adicional; begin
  r := public.fe_adicional_solicitar('00000000-0000-0000-0243-0000000001a0');
  perform public._t_igual('solicitar deja pendiente de pago', r.estado, 'PENDIENTE_PAGO');
  perform public._t_igual('precio del adicional', r.precio_mensual, 109900::numeric);
  perform public._t_igual('módulo sigue inactivo', (public.fe_opciones_documento('00000000-0000-0000-0243-000000000a01') ->> 'modulo_activo')::boolean, false);
  perform public._t_rechaza('el dueño no puede activarse solo', $q$select public.fe_adicional_confirmar_pago('00000000-0000-0000-0243-0000000001a0','bold-ref-0001',109900)$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('otro negocio no solicita', $q$select public.fe_adicional_solicitar('00000000-0000-0000-0243-0000000001b0')$q$, 'NO_AUTORIZADO');
  raise notice 'OK 243-1a adicional pendiente';
end $$;
select public._t_servicio();
do $$ declare r public.fe_adicional; h1 timestamptz; begin
  perform public._t_rechaza('importe menor al precio', $q$select public.fe_adicional_confirmar_pago('00000000-0000-0000-0243-0000000001a0','bold-ref-0001',50000)$q$, 'IMPORTE_NO_COINCIDE');
  r := public.fe_adicional_confirmar_pago('00000000-0000-0000-0243-0000000001a0','bold-ref-0001',109900);
  perform public._t_igual('pago confirmado activa', r.estado, 'ACTIVO');
  h1 := r.activo_hasta;
  r := public.fe_adicional_confirmar_pago('00000000-0000-0000-0243-0000000001a0','bold-ref-0001',109900);
  perform public._t_igual('la misma referencia no extiende dos veces', r.activo_hasta, h1);
  perform public._t_rechaza('negocio sin solicitud no se activa', $q$select public.fe_adicional_confirmar_pago('00000000-0000-0000-0243-0000000001b0','bold-ref-0002',109900)$q$, 'ADICIONAL_NO_SOLICITADO');
  raise notice 'OK 243-1b adicional activo solo con pago confirmado';
end $$;
select public._t_yo();

-- 2 · Perfil tributario: no hay atajo para «no obligado»; habilitación solo por servicio; producción bloqueada
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare p public.fe_perfil_tributario; begin
  perform public._t_rechaza('no obligado exige fuente', $q$select public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"obligacion_facturar":"NO_OBLIGADO"}'::jsonb)$q$, 'OBLIGACION_FUENTE_REQUERIDA');
  perform public._t_rechaza('nit inválido', $q$select public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"nit":"12"}'::jsonb)$q$, 'NIT_INVALIDO');
  perform public._t_rechaza('otro negocio no configura', $q$select public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001b0','{"nit":"900111222"}'::jsonb)$q$, 'NO_AUTORIZADO');
  p := public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"nit":"900111222","dv":"3","razon_social":"Barbería A SAS","tipo_identificacion":"NIT","responsabilidades":["R-99-PN"],"direccion":"Cra 1 # 2-3","ciudad":"Cali","email":"a@barberia.test","rut_cargado":true,"responsable_iva":false,"obligacion_facturar":"INDETERMINADA"}'::jsonb);
  perform public._t_igual('perfil completo pasa a pendiente de autorización', p.estado_habilitacion, 'PENDIENTE_AUTORIZACION');
  perform public._t_rechaza('el dueño no se habilita solo', $q$select public.fe_habilitacion_registrar('00000000-0000-0000-0243-0000000001a0','HABILITACION_PRUEBAS')$q$, 'NO_AUTORIZADO');
  raise notice 'OK 243-2a perfil';
end $$;
select public._t_servicio();
do $$ declare p public.fe_perfil_tributario; begin
  perform public._t_rechaza('producción bloqueada por interruptor', $q$select public.fe_habilitacion_registrar('00000000-0000-0000-0243-0000000001a0','HABILITADO_PRODUCCION',null,null,null,'FE',null,1,100,'PRODUCCION')$q$, 'PRODUCCION_NO_PERMITIDA');
  perform public._t_rechaza('rango inválido', $q$select public.fe_habilitacion_registrar('00000000-0000-0000-0243-0000000001a0','HABILITACION_PRUEBAS',null,null,null,'FE',null,100,1,'SANDBOX')$q$, 'RANGO_INVALIDO');
  p := public.fe_habilitacion_registrar('00000000-0000-0000-0243-0000000001a0','HABILITACION_PRUEBAS','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','test-set-1','SETP','18760000001',1099000000,1099000100,'SANDBOX');
  perform public._t_igual('habilitación en pruebas', p.estado_habilitacion, 'HABILITACION_PRUEBAS');
  perform public._t_igual('ambiente sandbox', p.ambiente, 'SANDBOX');
  raise notice 'OK 243-2b habilitación';
end $$;
select public._t_yo();

-- 3 · Obligación y comprobante interno: la interfaz no puede eludir una obligación
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare o jsonb; d public.fe_documento; d2 public.fe_documento; begin
  o := public.fe_opciones_documento('00000000-0000-0000-0243-000000000a01');
  perform public._t_igual('módulo activo', (o ->> 'modulo_activo')::boolean, true);
  perform public._t_igual('primera vez muestra el modal', (o ->> 'primera_vez')::boolean, true);
  perform public._t_igual('indeterminada: interno bloqueado', (o -> 'interno' ->> 'permitida')::boolean, false);
  perform public._t_igual('factura disponible', (o -> 'factura' ->> 'permitida')::boolean, true);
  perform public._t_igual('la segunda vez ya no es primera', (public.fe_opciones_documento('00000000-0000-0000-0243-000000000a01') ->> 'primera_vez')::boolean, false);
  perform public._t_rechaza('el servidor rechaza el interno si es indeterminada', $q$select public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a01')$q$, 'COMPROBANTE_INTERNO_NO_PERMITIDO');
  perform public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"nit":"900111222","dv":"3","razon_social":"Barbería A SAS","tipo_identificacion":"NIT","responsabilidades":["R-99-PN"],"direccion":"Cra 1 # 2-3","ciudad":"Cali","email":"a@barberia.test","rut_cargado":true,"obligacion_facturar":"OBLIGADO","obligacion_fuente":"Concepto del contador 2026"}'::jsonb);
  perform public._t_rechaza('obligado: interno bloqueado en el servidor', $q$select public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a01')$q$, 'COMPROBANTE_INTERNO_NO_PERMITIDO');
  perform public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"nit":"900111222","dv":"3","razon_social":"Barbería A SAS","tipo_identificacion":"NIT","responsabilidades":["R-99-PN"],"direccion":"Cra 1 # 2-3","ciudad":"Cali","email":"a@barberia.test","rut_cargado":true,"obligacion_facturar":"NO_OBLIGADO","obligacion_fuente":"Concepto del contador 2026","siempre_emitir":true}'::jsonb);
  perform public._t_rechaza('siempre emitir: interno bloqueado', $q$select public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a01')$q$, 'COMPROBANTE_INTERNO_NO_PERMITIDO');
  perform public.fe_perfil_guardar('00000000-0000-0000-0243-0000000001a0','{"nit":"900111222","dv":"3","razon_social":"Barbería A SAS","tipo_identificacion":"NIT","responsabilidades":["R-99-PN"],"direccion":"Cra 1 # 2-3","ciudad":"Cali","email":"a@barberia.test","rut_cargado":true,"obligacion_facturar":"NO_OBLIGADO","obligacion_fuente":"Concepto del contador 2026","siempre_emitir":false}'::jsonb);
  d := public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a01');
  perform public._t_igual('comprobante generado', d.estado, 'GENERADO');
  perform public._t_igual('consecutivo interno propio', d.numero_interno, 1::bigint);
  perform public._t_igual('sin CUFE', d.cufe is null, true);
  perform public._t_igual('sin consecutivo fiscal', d.consecutivo is null, true);
  perform public._t_igual('propina separada', d.propina, 3000::numeric);
  perform public._t_igual('total = servicio', (d.totales ->> 'total')::numeric, 50000::numeric);
  d2 := public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a01');
  perform public._t_igual('repetir no duplica', d2.id, d.id);
  perform public._t_igual('segunda venta: número 2', (public.fe_generar_comprobante_interno('00000000-0000-0000-0243-000000000a02')).numero_interno, 2::bigint);
  perform public._t_rechaza('no se convierte en factura en silencio', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a01','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana Gómez","email":"ana@test.com"}'::jsonb)$q$, 'YA_TIENE_COMPROBANTE_INTERNO');
  perform set_config('role','postgres',true); perform public._t_rechaza('el comprobante no se edita', $q$update public.fe_documento set notas = 'x' where tipo = 'COMPROBANTE_INTERNO'$q$, 'FE_COMPROBANTE_INMUTABLE');
  perform public._t_igual('el comprobante no consume KIAI (sin eventos de envío)', (select count(*)::int from public.fe_documento_evento where evento like 'RESULTADO_%'), 0);
  raise notice 'OK 243-3 obligación y comprobante interno';
end $$;
select public._t_yo();

-- 4 · Factura: validación, borrador, idempotencia y confirmación
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare d public.fe_documento; d2 public.fe_documento; c jsonb; begin
  c := public.fe_cliente_para_factura('00000000-0000-0000-0243-000000000a03');
  perform public._t_igual('cliente existente sin identificación fiscal', c ->> 'origen', 'CRM_SIN_IDENTIFICACION');
  perform public._t_rechaza('número de documento inválido', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a03','{"tipo_documento":"CC","numero":"12","razon_social":"Ana Gómez","email":"ana@test.com"}'::jsonb)$q$, 'COMPRADOR_NUMERO');
  perform public._t_rechaza('correo inválido', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a03','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana Gómez","email":"no-es-correo"}'::jsonb)$q$, 'COMPRADOR_CORREO');
  perform public._t_rechaza('NIT exige dígito de verificación', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a03','{"tipo_documento":"NIT","numero":"900555111","razon_social":"Empresa SAS","email":"e@test.com"}'::jsonb)$q$, 'COMPRADOR_DV');
  d := public.fe_preparar_factura('00000000-0000-0000-0243-000000000a03','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana Gómez","email":"ana@test.com"}'::jsonb, false);
  perform public._t_igual('borrador', d.estado, 'BORRADOR');
  perform public._t_igual('total de la factura sin propina', (d.totales ->> 'total')::numeric, 50000::numeric);
  perform public._t_igual('sin IVA si no es responsable', (d.totales ->> 'iva')::numeric, 0::numeric);
  perform public._t_igual('sin consecutivo hasta confirmar', d.consecutivo is null, true);
  perform public._t_igual('no guardó cliente sin autorización', (select count(*)::int from public.fe_cliente_fiscal), 0);
  d2 := public.fe_preparar_factura('00000000-0000-0000-0243-000000000a03','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana María Gómez","email":"ana@test.com"}'::jsonb, false);
  perform public._t_igual('corregir datos reutiliza el mismo documento', d2.id, d.id);
  perform public._t_igual('una sola factura por venta', (select count(*)::int from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a03'), 1);
  perform public._t_igual('la corrección no tocó la ficha maestra', (select count(*)::int from public.fe_cliente_fiscal), 0);
  d := public.fe_confirmar_emision(d.id);
  perform public._t_igual('confirmada queda en cola', d.estado, 'EN_COLA');
  perform public._t_igual('consecutivo asignado', d.consecutivo, 1099000000::bigint);
  perform public._t_igual('prefijo', d.prefijo, 'SETP');
  d2 := public.fe_confirmar_emision(d.id);
  perform public._t_igual('doble clic: mismo documento', d2.id, d.id);
  perform public._t_igual('doble clic: mismo consecutivo', d2.consecutivo, 1099000000::bigint);
  perform public._t_igual('el siguiente consecutivo avanzó una sola vez', (select consecutivo_actual from public.fe_perfil_tributario where negocio_id = '00000000-0000-0000-0243-0000000001a0'), 1099000001::bigint);
  raise notice 'OK 243-4 factura: borrador, idempotencia y cola';
end $$;
select public._t_yo();

-- 5 · Resultados de KIAI: solo el servicio; aceptada final; eventos duplicados y fuera de orden
select public._t_servicio();
do $$ declare d public.fe_documento; v_id uuid; begin
  select documento_id into v_id from public.fe_tomar_envios(5) limit 1;
  perform public._t_igual('el envío toma el documento', (select estado from public.fe_documento where tipo = 'FACTURA' and estado = 'ENVIANDO'), 'ENVIANDO');
  perform public._t_rechaza('aceptada sin CUFE no vale', format($q$select public.fe_registrar_resultado(%L,'ACEPTADA')$q$, v_id), 'ACEPTADA_SIN_CUFE');
  d := public.fe_registrar_resultado(v_id, 'EN_VALIDACION', '33333333-3333-4333-8333-333333333333', null, null, '{"req":1}'::jsonb, '{"Envio":{"Valido":true}}'::jsonb, 'evt-1');
  perform public._t_igual('respuesta inicial NO es aceptación DIAN', d.estado, 'EN_VALIDACION');
  d := public.fe_registrar_resultado(v_id, 'ACEPTADA', '33333333-3333-4333-8333-333333333333', 'CUFE0123456789ABCDEF', null, null, '{"estado":"ok"}'::jsonb, 'evt-2');
  perform public._t_igual('aceptada con CUFE', d.estado, 'ACEPTADA');
  d := public.fe_registrar_resultado(v_id, 'EN_VALIDACION', null, null, null, null, null, 'evt-0-tardio');
  perform public._t_igual('evento tardío no retrocede', d.estado, 'ACEPTADA');
  d := public.fe_registrar_resultado(v_id, 'RECHAZADA', null, null, 'tardío', null, null, 'evt-3');
  perform public._t_igual('rechazo posterior no pisa la aceptación', d.estado, 'ACEPTADA');
  perform public.fe_registrar_resultado(v_id, 'ACEPTADA', null, 'CUFE0123456789ABCDEF', null, null, null, 'evt-2');
  perform public._t_igual('evento duplicado no se reprocesa', (select count(*)::int from public.fe_documento_evento where documento_id = v_id and evento_externo_id = 'evt-2'), 1);
  perform set_config('role','postgres',true); perform public._t_rechaza('aceptada es inmutable', format($q$update public.fe_documento set cufe = 'OTRO-CUFE-000000' where id = %L$q$, v_id), 'FE_ACEPTADA_INMUTABLE');
  perform set_config('role','postgres',true); perform public._t_rechaza('no se borra', format($q$delete from public.fe_documento where id = %L$q$, v_id), 'FE_DOCUMENTO_NO_SE_BORRA');
  raise notice 'OK 243-5 resultados KIAI';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ begin
  perform public._t_rechaza('el dueño no registra resultados', $q$select public.fe_registrar_resultado(gen_random_uuid(),'ACEPTADA',null,'CUFE0123456789ABCDEF')$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('el dueño no toma envíos', $q$select * from public.fe_tomar_envios(1)$q$, 'NO_AUTORIZADO');
end $$;
select public._t_yo();

-- 6 · Rechazo: corrección segura sin duplicar y sin contar como documento cobrable
select public._t_como('00000000-0000-0000-0243-0000000000a1');
select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a04','{"tipo_documento":"CC","numero":"7788990011","razon_social":"Luis Pérez","email":"luis@test.com"}'::jsonb, true) is not null;
select public.fe_confirmar_emision((select id from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a04')) is not null;
select public._t_servicio();
select count(*) from public.fe_tomar_envios(5);
select public.fe_registrar_resultado((select id from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a04'), 'RECHAZADA', null, null, 'Rechazo DIAN: dato del adquirente inválido') is not null;
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare d public.fe_documento; antes bigint; begin
  select * into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a04';
  perform public._t_igual('rechazada visible con motivo', d.motivo_rechazo, 'Rechazo DIAN: dato del adquirente inválido');
  perform public._t_igual('rechazada no tiene CUFE', d.cufe is null, true);
  antes := d.consecutivo;
  d := public.fe_preparar_factura('00000000-0000-0000-0243-000000000a04','{"tipo_documento":"CC","numero":"7788990011","razon_social":"Luis Pérez Rojas","email":"luis.perez@test.com"}'::jsonb);
  perform public._t_igual('corregida vuelve a borrador', d.estado, 'BORRADOR');
  d := public.fe_confirmar_emision(d.id);
  perform public._t_igual('reintento: mismo consecutivo', d.consecutivo, antes);
  perform public._t_igual('reintento: sigue siendo una sola factura', (select count(*)::int from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a04'), 1);
  perform public._t_igual('ficha del cliente guardada solo porque se autorizó', (select count(*)::int from public.fe_cliente_fiscal), 1);
  raise notice 'OK 243-6 rechazo y reintento seguro';
end $$;
select public._t_yo();

-- 7 · Devoluciones: comisión proporcional, nota crédito preparada (solo con factura aceptada)
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare r jsonb; r2 jsonb; ganancia numeric; begin
  select coalesce(sum(comision), 0) into ganancia from public.staff_ganancia where reserva_id = '00000000-0000-0000-0243-000000000a03';
  r := public.registrar_devolucion_pos('00000000-0000-0000-0243-000000000a03', 'PARCIAL', 10000, 'EFECTIVO', 'Cliente inconforme con el corte', '[]'::jsonb, 'clave-f243-0001');
  perform public._t_igual('nota crédito preparada con factura aceptada', (r ->> 'nota_credito_preparada')::boolean, true);
  perform public._t_igual('la nota queda PREPARADA, no emitida', (select estado from public.fe_documento where tipo = 'NOTA_CREDITO' and devolucion_id = (r ->> 'id')::uuid), 'PREPARADA');
  perform public._t_igual('vinculada a la factura original', (select documento_origen_id from public.fe_documento where tipo = 'NOTA_CREDITO' and devolucion_id = (r ->> 'id')::uuid), (select id from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a03' and tipo = 'FACTURA'));
  if ganancia > 0 then
    perform public._t_igual('ajuste de comisión proporcional (20 %)', (select -sum(monto) from public.ganancia_ajuste where devolucion_id = (r ->> 'id')::uuid), round(ganancia * 0.2, 2));
    perform public._t_igual('la comisión original se conserva', (select coalesce(sum(comision), 0) from public.staff_ganancia where reserva_id = '00000000-0000-0000-0243-000000000a03'), ganancia);
    raise notice 'OK 243-7a comisión ajustada: original %, ajuste %', ganancia, round(ganancia * 0.2, 2);
  else raise notice 'AVISO 243-7a: la reserva no generó comisión en la prueba; ajuste no verificado';
  end if;
  r2 := public.registrar_devolucion_pos('00000000-0000-0000-0243-000000000a03', 'PARCIAL', 10000, 'EFECTIVO', 'Cliente inconforme con el corte', '[]'::jsonb, 'clave-f243-0001');
  perform public._t_igual('reintento idempotente', (r2 ->> 'repetida')::boolean, true);
  perform public._t_igual('una sola nota crédito', (select count(*)::int from public.fe_documento where tipo = 'NOTA_CREDITO'), 1);
  r := public.registrar_devolucion_pos('00000000-0000-0000-0243-000000000a01', 'PARCIAL', 5000, 'EFECTIVO', 'Descuento por demora', '[]'::jsonb, 'clave-f243-0002');
  perform public._t_igual('comprobante interno: sin nota crédito', (r ->> 'nota_credito_preparada')::boolean, false);
  perform public._t_igual('sigue habiendo una sola nota crédito', (select count(*)::int from public.fe_documento where tipo = 'NOTA_CREDITO'), 1);
  raise notice 'OK 243-7 devoluciones y notas crédito';
end $$;
select public._t_yo();

-- 8 · Consumo para el superadministrador: solo facturas aceptadas; sin internos ni rechazadas
select public._t_como('00000000-0000-0000-0243-0000000000e1');
do $$ declare c jsonb; begin
  c := public.fe_consumo_mensual(extract(year from now())::int, extract(month from now())::int);
  perform public._t_igual('solo cuenta la factura aceptada', (c ->> 'documentos_cobrables')::int, 1);
  perform public._t_igual('tarifa del primer tramo', (c ->> 'tarifa_unitaria')::numeric, 50::numeric);
  perform public._t_igual('costo estimado', (c ->> 'costo_estimado')::numeric, 50::numeric);
  perform public._t_igual('ingreso del adicional', (c ->> 'ingreso_adicional')::numeric, 109900::numeric);
  perform public._t_igual('hay una factura pendiente en el negocio', (c -> 'por_negocio' -> 0 ->> 'pendientes')::int, 1);
  perform public._t_igual('tarifa por volumen: 1.000', public.fe_tarifa_unitaria(1000), 50::numeric);
  perform public._t_igual('tarifa por volumen: 1.001', public.fe_tarifa_unitaria(1001), 45::numeric);
  perform public._t_igual('tarifa por volumen: 300.000', public.fe_tarifa_unitaria(300000), 25::numeric);
  perform public.fe_conciliacion_registrar(extract(year from now())::int, extract(month from now())::int, 1, 50, 'prueba');
  perform public._t_igual('costo real conciliado', (public.fe_consumo_mensual(extract(year from now())::int, extract(month from now())::int) -> 'conciliacion' ->> 'valor_facturado')::numeric, 50::numeric);
  raise notice 'OK 243-8 consumo y costos';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ begin
  perform public._t_rechaza('el dueño no ve el consumo de KIAI', $q$select public.fe_consumo_mensual(2026, 12)$q$, 'NO_AUTORIZADO');
  perform public._t_igual('el dueño no ve la respuesta cruda de KIAI', (select count(*)::int from public.fe_documento_payload), 0);
end $$;
select public._t_yo();

-- 9 · Aislamiento entre barberías (negocio B no ve ni toca lo de A)
select public._t_como('00000000-0000-0000-0243-0000000000d1');
do $$ begin
  perform public._t_igual('B no ve documentos de A', (select count(*)::int from public.fe_documento), 0);
  perform public._t_igual('B no ve el perfil de A', (select count(*)::int from public.fe_perfil_tributario), 0);
  perform public._t_igual('B no ve fichas fiscales de A', (select count(*)::int from public.fe_cliente_fiscal), 0);
  perform public._t_rechaza('B no consulta opciones de una venta de A', $q$select public.fe_opciones_documento('00000000-0000-0000-0243-000000000a03')$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('B no prepara factura de A', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000a05','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana","email":"ana@test.com"}'::jsonb)$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('B sin adicional: factura no disponible', $q$select public.fe_preparar_factura('00000000-0000-0000-0243-000000000b01','{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana","email":"ana@test.com"}'::jsonb)$q$, 'FACTURA_NO_DISPONIBLE');
  raise notice 'OK 243-9 aislamiento';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000f1');
do $$ begin
  perform public._t_igual('intruso no ve nada', (select count(*)::int from public.fe_documento) + (select count(*)::int from public.fe_perfil_tributario), 0);
  perform public._t_rechaza('intruso no escribe directo', $q$insert into public.fe_documento (negocio_id, sede_id, reserva_id, tipo, estado) values ('00000000-0000-0000-0243-0000000001a0','00000000-0000-0000-0243-0000000002a0','00000000-0000-0000-0243-000000000a05','FACTURA','ACEPTADA')$q$, 'row-level security');
end $$;
select public._t_yo();
rollback;
