-- Pruebas de las migraciones 219-221 (cobros propios de StylerNow y facturación electrónica). Base LOCAL, todo con ROLLBACK:
--   docker exec -i supabase_db_stylernow psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < tests/sql/facturacion_219_221.sql
begin;
-- La base local puede tener documentos de otras corridas (p. ej. las pruebas de integración de pagos): se apartan solo en esta transacción.
set local session_replication_role = replica;
delete from public.documento_fiscal_evento;
delete from public.documento_fiscal;
delete from public.reembolso_fiscal;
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
    insert into auth.users (id, email, aud, role) values (u, 'f221-' || u || '@t.l', 'authenticated', 'authenticated');
    insert into public.perfil (id, nombre) values (u, 'F221') on conflict (id) do nothing;
  end loop;
  update public.perfil set es_supersu = false where es_supersu;
  update public.perfil set es_supersu = true where id = su;
  insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo) values
    (n, d, 'Barbería F221', 'f221-' || left(n::text, 8), 'Cali', 'CO'), (n2, o, 'Otra F221', 'f221b-' || left(n2::text, 8), 'Cali', 'CO');
  insert into public.suscripcion (negocio_id, plan_codigo, estado, pais_codigo, fecha_proximo_cobro)
  select x, 'ESSENTIAL', 'TRIAL', 'CO', now() + interval '1 day' from unnest(array[n, n2]) x where not exists (select 1 from public.suscripcion s where s.negocio_id = x);
  update public.suscripcion set estado = 'TRIAL', plan_codigo = 'ESSENTIAL', ciclo = 'MENSUAL', prueba_inicio = now(), prueba_fin = now() + interval '1 day' where negocio_id in (n, n2);
  update public.negocio set estado = 'ACTIVO', plan_codigo = 'ESSENTIAL' where id in (n, n2);
  update public.facturacion_control set activo_desde = now() - interval '1 minute', pausada = false;
end $$;

-- 1,2,3,4,5 · aprobado, rechazo, rechazo→aprobación, repetido, rechazo tardío
do $$
declare n uuid := pg_temp.f('neg'); p uuid; r jsonb;
begin
  perform pg_temp.sistema();
  p := pg_temp.cobro(n, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  insert into _f values ('pago_plan', p);
  perform pg_temp.aplicar(p, '7000001', 'RECHAZADO');
  perform pg_temp.ok((select estado from public.pago where id = p) = 'RECHAZADO' and pg_temp.docs(p) = 0, '2 · pago rechazado: sin factura');
  r := pg_temp.aplicar(p, '7000002', 'APROBADO');
  perform pg_temp.ok((r->>'procesado')::boolean and (select estado from public.pago where id = p) = 'APROBADO', '3 · rechazo y luego aprobación: se procesa');
  perform pg_temp.ok((select estado = 'ACTIVA' and plan_codigo = 'STUDIO' from public.suscripcion where negocio_id = n), '3 · el servicio queda activo');
  perform pg_temp.ok((select count(*) from public.pago_intento where pago_id = p) = 2, '3 · se conservan los dos intentos');
  perform pg_temp.ok(pg_temp.docs(p) = 1, '1 · exactamente una tarea de facturación');
  perform pg_temp.aplicar(p, '7000002', 'APROBADO');
  perform pg_temp.ok(pg_temp.docs(p) = 1 and (select count(*) from public.evento_auditoria where negocio_id = n and accion = 'PLAN_PAGADO') = 1, '4 · aprobación repetida no duplica');
  perform pg_temp.aplicar(p, '7000001', 'RECHAZADO');
  perform pg_temp.ok((select estado from public.pago where id = p) = 'APROBADO', '5 · rechazo tardío no degrada');
  -- 6 · segundo cobro aprobado real
  r := pg_temp.aplicar(p, '7000003', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION' and (select count(*) from public.pago_revision where pago_id = p and tipo = 'DOBLE_COBRO' and id_transaccion = '7000003') = 1, '6 · doble cobro queda en revisión');
  perform pg_temp.aplicar(p, '7000003', 'APROBADO');
  perform pg_temp.ok((select count(*) from public.pago_revision where pago_id = p) = 1 and pg_temp.docs(p) = 1, '6 · sin segunda factura ni caso repetido');
  -- 7 · pendiente
  p := pg_temp.cobro(pg_temp.f('neg2'), 69900, '{"concepto":"PLAN","plan_codigo_nuevo":"ESSENTIAL","ciclo":"MENSUAL"}');
  perform pg_temp.ok(pg_temp.docs(p) = 0, '7 · pago pendiente no factura');
  -- 8 · sandbox
  perform pg_temp.ok((select entorno from public.documento_fiscal where pago_id = pg_temp.f('pago_plan')) = 'SANDBOX', '8 · pago sandbox solo genera documento sandbox');
  perform pg_temp.ok((select count(*) from public.fiscal_tomar('matias', 'PRODUCCION')) = 0 or not exists (select 1 from public.documento_fiscal where entorno = 'PRODUCCION' and pago_id = pg_temp.f('pago_plan')), '8 · el worker de producción no lo toma');
end $$;

-- 12 · conceptos propios
-- La venta de créditos de IA está retirada (222): el disparador se apaga solo en esta transacción para probar la facturación de pagos históricos de ese concepto.
alter table public.pago disable trigger pago_sin_venta_creditos_ia;
do $$
declare n uuid := pg_temp.f('neg'); p uuid; c record;
begin
  perform pg_temp.sistema();
  for c in select * from (values ('PAQUETE_CREDITOS_IA'::public.pago_tipo, '{"creditos":"100"}'::jsonb, 'CREDITOS_IA')) v(t, m, e) loop
    p := pg_temp.cobro(n, 20000, c.m, c.t); perform pg_temp.aplicar(p, '71' || (random() * 1000000)::int, 'APROBADO');
    perform pg_temp.ok((select concepto from public.documento_fiscal where pago_id = p) = c.e, '12 · concepto ' || c.e);
  end loop;
  p := pg_temp.cobro(n, 50000, '{"concepto":"ADS_RECARGA","monto_recarga":50000}'); perform pg_temp.aplicar(p, '7200001', 'APROBADO');
  perform pg_temp.ok((select concepto from public.documento_fiscal where pago_id = p) = 'ADS_RECARGA', '12 · concepto ADS_RECARGA');
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7200002', 'APROBADO');
  perform pg_temp.ok((select concepto from public.documento_fiscal where pago_id = p) = 'MI_MARCA', '12 · concepto MI_MARCA');
  p := pg_temp.cobro(n, 1000, '{"concepto":"ALGO_NUEVO"}'); perform pg_temp.aplicar(p, '7200003', 'APROBADO');
  perform pg_temp.ok(pg_temp.docs(p) = 0, '12 · concepto desconocido no se factura');
  p := pg_temp.cobro(n, 70000, '{"plan_codigo_nuevo":"STUDIO","dias_restantes":15}');
  perform pg_temp.ok((select metadata->>'concepto' = 'UPGRADE' and metadata->'foto' ? 'precio_lista_mensual' from public.pago where id = p), '12 · mejora con concepto explícito y foto del precio');
  update public.pago set estado = 'RECHAZADO' where id = p;
end $$;

-- 13-16 · exclusiones: dinero de la barbería
do $$
declare n uuid := pg_temp.f('neg'); p uuid; t public.pago_tipo;
begin
  perform pg_temp.sistema();
  insert into public.conexion_pago_negocio (negocio_id, estado, entorno, cuenta_externa_id, access_token_cifrado, token_expira_at)
  values (n, 'CONECTADA', 'SANDBOX', '999001', 'v1.a.b.c', now() + interval '1 day');
  foreach t in array array['SENA', 'SALDO', 'PROPINA', 'GIFT_CARD', 'MEMBRESIA']::public.pago_tipo[] loop
    insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, id_transaccion_pasarela)
    values (n, t, 20000, 'APROBADO', 'MERCADOPAGO', 'PRODUCCION', 'EXC-' || t) returning id into p;
    perform pg_temp.ok((select cuenta_cobro = 'NEGOCIO' and conexion_pago_id is not null from public.pago where id = p), '16 · ' || t || ' se cobra en la cuenta de la barbería');
    perform pg_temp.ok(pg_temp.docs(p) = 0 and public.fiscal_encolar_pago(p) is null, '13-15 · ' || t || ' no factura');
    perform pg_temp.ok(public.fiscal_registrar_reembolso(p, 'ADMIN', 'x-' || t, 100, 'CONFIRMADO') is null, '42 · ' || t || ' no genera nota crédito');
  end loop;
  -- 17 · regresión: el flujo de la barbería conserva su comportamiento (219 solo toca cobros de StylerNow)
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno) values (n, 'PROPINA', 5000, 'PENDIENTE', 'MERCADOPAGO', 'SANDBOX') returning id into p;
  perform public.aplicar_evento_pago(p, '7500001', 'RECHAZADO');
  perform pg_temp.ok(public.aplicar_evento_pago(p, '7500002', 'APROBADO')->>'motivo' = 'YA_PROCESADO'
    and not exists (select 1 from public.pago_intento where pago_id = p), '17 · cobros de barbería sin cambios (comportamiento previo)');
  -- histórico marcado PLATAFORMA con reserva o pasarela ajena: la clasificación no se fía de cuenta_cobro
  perform pg_temp.ok((select public._fiscal_concepto(jsonb_populate_record(null::public.pago,
    jsonb_build_object('tipo', 'SENA', 'cuenta_cobro', 'PLATAFORMA', 'negocio_id', n, 'pasarela', 'MERCADOPAGO'))) is null), '16 · seña histórica marcada PLATAFORMA excluida');
  perform pg_temp.ok((select public._fiscal_concepto(jsonb_populate_record(null::public.pago,
    jsonb_build_object('tipo', 'SUSCRIPCION', 'cuenta_cobro', 'NEGOCIO', 'negocio_id', n, 'pasarela', 'MERCADOPAGO', 'metadata', '{"concepto":"PLAN"}'::jsonb))) is null), '16 · cuenta de la barbería excluida');
end $$;

-- Perfil fiscal, aislamiento y configuración
do $$
declare n uuid := pg_temp.f('neg'); d uuid := pg_temp.f('dueno');
begin
  perform pg_temp.como(pg_temp.f('otro'));
  begin perform public.perfil_fiscal_guardar(n, '{}'); raise exception 'FALLA: intruso guardó perfil';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform pg_temp.como(d);
  begin perform public.perfil_fiscal_guardar(n, '{"tipo_persona":"JURIDICA","tipo_documento":"NIT","numero":"900123456","dv":"1","razon_social":"Prueba SAS","email_facturacion":"f@t.co"}');
        raise exception 'FALLA: aceptó DV errado';
  exception when others then if sqlerrm not like '%DIGITO_VERIFICACION_INVALIDO%' then raise; end if; end;
  begin perform public.fiscal_admin_control(true, null, 'motivo suficientemente largo'); raise exception 'FALLA: dueño administró';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  raise notice 'OK perfil: solo el dueño, DV validado, administración solo SuperSU';
end $$;

-- 18,26,27,36-41 · emisión (simulada a nivel de base), configuración, notas crédito
do $$
declare n uuid := pg_temp.f('neg'); d uuid := pg_temp.f('dueno'); su uuid := pg_temp.f('super'); p uuid := pg_temp.f('pago_plan');
  doc public.documento_fiscal; r jsonb; v_dv text := public.fiscal_nit_dv('900123456'); c text; v_nota public.documento_fiscal;
begin
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day' where pago_id <> p;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(r->>'estado' = 'PENDIENTE_CONFIG', 'sin matriz contable aprobada no se emite');
  perform pg_temp.como(su);
  perform public.fiscal_admin_emisor(jsonb_build_object('nit', '900123456', 'dv', v_dv, 'razon_social', 'Emisor de Prueba SAS', 'rut_verificado', true, 'rut_verificado_por', 'prueba'), 'configuración de prueba');
  foreach c in array array['PLAN', 'UPGRADE', 'CREDITOS_IA', 'ADS_RECARGA', 'MI_MARCA'] loop
    perform public.fiscal_admin_concepto(c, '{"tratamiento_iva":"EXCLUIDO","momento_emision":"AL_PAGO","aprobado":true,"aprobado_por":"CONTADOR PRUEBA","evidencia":"acta de prueba","vigente_desde":"2026-01-01"}', 'aprobación de prueba');
  end loop;
  perform public.fiscal_admin_medio_pago('credit_card', '48', 'CONTADOR PRUEBA', 'aprobación de prueba');
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"18760000001","prefijo":"SETP","desde":990000000,"hasta":990000001,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'resolución de prueba');
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"NOTA_CREDITO","numero_resolucion":"NC-1","prefijo":"NC","desde":1,"hasta":100,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'resolución de prueba');
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(r->>'estado' = 'PENDIENTE_DATOS', 'pago aprobado sin perfil: servicio activo y documento PENDIENTE_DATOS');
  perform pg_temp.como(d);
  perform public.perfil_fiscal_guardar(n, jsonb_build_object('tipo_persona', 'JURIDICA', 'tipo_documento', 'NIT', 'numero', '900123456', 'dv', v_dv, 'razon_social', 'Barbería Prueba SAS', 'email_facturacion', 'facturas@t.co'));
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok((r->>'ok')::boolean and (r->'emision'->>'numero')::bigint = 990000000 and (r->'emision'->'totales'->>'total')::numeric = 139900, 'emisión congelada: número reservado y total = cobro');
  perform pg_temp.ok(r->'emision'->'lineas'->0->>'periodo_hasta' is not null and r->'emision'->'lineas'->0->>'descripcion' ilike '%studio%', '12 · descripción y periodo del plan');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  -- 21/worker caído: lease vencido tras transmitir → INCIERTA, se consulta, no se reemite
  update public.documento_fiscal set lease_hasta = now() - interval '1 second' where id = doc.id;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  perform pg_temp.ok(doc.estado = 'INCIERTA' and doc.numero = 990000000, '21 · worker caído tras transmitir: INCIERTA con el mismo número');
  perform pg_temp.ok((select count(*) from public.fiscal_tomar('yabi', 'SANDBOX', 5) x where x.id = doc.id) = 0, 'sin cambio silencioso de proveedor');
  perform pg_temp.ok(public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-doble', 139900, 'CONFIRMADO', null, null, '7000003') is null,
    '6 · devolver el segundo cargo no toca la factura legítima');
  -- 38 · reembolso no confirmado antes de validar
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-pend', 1000, 'SOLICITADO', null, null, '7000002');
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-1', 39900, 'CONFIRMADO', null, null, '7000002');
  perform pg_temp.ok(not exists (select 1 from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO'), '38 · sin factura validada no hay nota todavía');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"VALIDADA","cufe":"cufe-prueba-0001"}');
  perform pg_temp.ok((select estado = 'VALIDADA' from public.documento_fiscal where id = doc.id), '18 · validada con CUFE (simulada)');
  perform pg_temp.ok((select count(*) = 1 and min(total) = 39900 and min(foto->>'motivo') = 'DEVOLUCION_PARCIAL' from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO'), '37 · reembolso parcial confirmado → una nota parcial');
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-1', 39900, 'CONFIRMADO', null, null, '7000002');
  perform pg_temp.ok((select count(*) from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO') = 1, '39 · reembolso repetido no duplica');
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-fail', 5000, 'RECHAZADO', null, null, '7000002');
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-2', 100000, 'CONFIRMADO', null, null, '7000002');
  perform pg_temp.ok((select count(*) = 2 and sum(total) = 139900 from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO'), '40 · parciales acumulados = factura');
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-3', 1, 'CONFIRMADO', null, null, '7000002');
  perform pg_temp.ok((select sum(total) from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO') = 139900
    and exists (select 1 from public.pago_revision where pago_id = p and tipo = 'REEMBOLSO_EXCEDE'), '40 · nunca excede; abre revisión');
  begin update public.documento_fiscal set estado = 'PENDIENTE' where id = doc.id; raise exception 'FALLA: degradó una validada';
  exception when others then if sqlerrm not like '%DOCUMENTO_VALIDADO_INMUTABLE%' then raise; end if; end;
  begin update public.documento_fiscal set total = 1 where id = doc.id; raise exception 'FALLA: cambió el total';
  exception when others then if sqlerrm not like '%DOCUMENTO_CAMPO_INMUTABLE%' then raise; end if; end;
  -- la nota se emite referenciando la factura
  select * into v_nota from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(v_nota.id, v_nota.lease_token, 'matias');
  perform pg_temp.ok(v_nota.tipo = 'NOTA_CREDITO' and r->'emision'->'nota'->'factura'->>'cufe' = 'cufe-prueba-0001', '36 · nota referencia CUFE y número originales');
  perform public.fiscal_marcar_transmision(v_nota.id, v_nota.lease_token, '{}');
  perform public.fiscal_resultado(v_nota.id, v_nota.lease_token, '{"estado":"RECHAZADA","motivo":"prueba"}');
  perform pg_temp.como(su);
  perform pg_temp.ok(public.fiscal_admin_reintentar(v_nota.id, 'corregida tras rechazo DIAN') = 'PENDIENTE', '19 · rechazada: se corrige y reintenta con el mismo número');
end $$;

-- 24/27 · numeración agotada y proveedor sin credenciales (pausa)
do $$
declare n uuid := pg_temp.f('neg'); p uuid; doc public.documento_fiscal; r jsonb; i int;
begin
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day';
  for i in 1..2 loop
    p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '73' || i || '0001', 'APROBADO');
    select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
    r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
    if i = 1 then update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null, estado = 'EN_VALIDACION' where id = doc.id; end if;
  end loop;
  perform pg_temp.ok(r->>'motivo' = 'NUMERACION_AGOTADA', '27 · numeración agotada detiene la emisión');
  perform public.fiscal_pausar('CREDENCIALES_VENCIDAS');
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7340001', 'APROBADO');
  perform pg_temp.ok((select estado from public.pago where id = p) = 'APROBADO' and pg_temp.docs(p) = 1 and (select count(*) from public.fiscal_tomar('matias', 'SANDBOX', 5)) = 0,
                     '25/26/28 · cola pausada: el pago y el servicio siguen, la factura espera');
end $$;

-- 10, 11 · transferencia verificada y cortesía
do $$
declare n uuid := pg_temp.f('neg'); su uuid := pg_temp.f('super'); p uuid; antes int;
begin
  perform pg_temp.como(pg_temp.f('dueno'));
  begin perform public.fiscal_admin_registrar_transferencia(n, 'PLAN', 69900, 'COMP-998877', 'SANDBOX', 'transferencia verificada en banco');
        raise exception 'FALLA: dueño registró transferencia';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform pg_temp.como(su);
  p := public.fiscal_admin_registrar_transferencia(n, 'PLAN', 69900, 'COMP-998877', 'SANDBOX', 'transferencia verificada en banco', 'ESSENTIAL', 'MENSUAL');
  perform pg_temp.ok(pg_temp.docs(p) = 1, '10 · transferencia verificada genera tarea');
  begin perform public.fiscal_admin_registrar_transferencia(n, 'PLAN', 69900, 'comp-998877', 'SANDBOX', 'repetida por error de nuevo');
        raise exception 'FALLA: referencia repetida';
  exception when unique_violation then raise notice 'OK 10 · la misma referencia no se registra dos veces'; end;
  select count(*) into antes from public.documento_fiscal;
  perform public.admin_activar_negocio_manual(n, 'ACTIVA', 'ESSENTIAL', 'CORTESIA', 'cortesía de prueba', 30);
  perform pg_temp.ok((select count(*) from public.documento_fiscal) = antes, '11 · cortesía no genera factura');
end $$;

-- Fallo del sistema fiscal no revierte el pago
do $$
declare n uuid := pg_temp.f('neg2'); p uuid;
begin
  perform pg_temp.sistema();
  alter table public.documento_fiscal add constraint _romper check (false) not valid;
  p := pg_temp.cobro(n, 69900, '{"concepto":"PLAN","plan_codigo_nuevo":"ESSENTIAL","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(p, '7400001', 'APROBADO');
  perform pg_temp.ok((select estado from public.pago where id = p) = 'APROBADO' and (select estado from public.suscripcion where negocio_id = n) = 'ACTIVA'
    and exists (select 1 from public.evento_auditoria where entidad_id = p and accion = 'FISCAL_ENCOLADO_FALLIDO'), '28 · fallo fiscal no revierte pago ni activación');
  alter table public.documento_fiscal drop constraint _romper;
  perform pg_temp.ok(public.fiscal_conciliar() >= 1 and pg_temp.docs(p) = 1, 'la conciliación recupera lo no encolado');
end $$;

-- Auditoría REQ-dfe802: doble cobro entre dos intenciones, en AMBOS órdenes
do $$
declare n uuid := pg_temp.f('neg'); a uuid; b uuid; orden int; antes int; docs int; r jsonb; k text;
begin
  perform pg_temp.sistema();
  update public.suscripcion set activacion_manual = false where negocio_id = n;
  -- Dentro de una sola transacción todos los cobros comparten la hora: lo anterior se fecha antes, como ocurre en la realidad.
  update public.pago set created_at = now() - interval '2 days', procesado_at = case when procesado_at is not null then now() - interval '1 day' end where negocio_id = n;
  for orden in 1..2 loop
    update public.pago set estado = 'RECHAZADO', metadata = metadata || '{"cerrado_por":"prueba"}' where negocio_id = n and estado = 'PENDIENTE';
    delete from public.pago_intento where false;
    -- Cada ronda usa un paquete distinto para no mezclarse con la anterior.
    k := 'paq-' || orden;
    a := pg_temp.cobro(n, 50000, jsonb_build_object('concepto', 'ADS_RECARGA', 'monto_recarga', 50000, 'paquete_id', k));
    perform pg_temp.aplicar(a, '77' || orden || '001', 'RECHAZADO');
    b := pg_temp.cobro(n, 50000, jsonb_build_object('concepto', 'ADS_RECARGA', 'monto_recarga', 50000, 'paquete_id', k));
    select coalesce(saldo_disponible, 0) into antes from public.ads_saldo where negocio_id = n;
    antes := coalesce(antes, 0);
    if orden = 1 then
      perform pg_temp.aplicar(a, '77' || orden || '002', 'APROBADO'); r := pg_temp.aplicar(b, '77' || orden || '003', 'APROBADO');
    else
      perform pg_temp.aplicar(b, '77' || orden || '003', 'APROBADO'); r := pg_temp.aplicar(a, '77' || orden || '002', 'APROBADO');
    end if;
    select pg_temp.docs(a) + pg_temp.docs(b) into docs;
    perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION' and docs = 1
      and (select saldo_disponible from public.ads_saldo where negocio_id = n) = antes + 50000
      and (select count(*) from public.pago_revision where pago_id in (a, b) and tipo = 'DOBLE_COBRO') = 1, 'P1 · doble cobro entre intenciones, orden ' || orden);
    r := case when orden = 1 then pg_temp.aplicar(b, '77' || orden || '003', 'APROBADO') else pg_temp.aplicar(a, '77' || orden || '002', 'APROBADO') end;
    perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION' and (select count(*) from public.pago_revision where pago_id in (a, b)) = 1,
      'F8 · el aviso repetido no abre un segundo caso, orden ' || orden);
  end loop;
  -- Plan: el cobro antiguo aprobado tarde no sobrescribe el plan superior ya pagado
  update public.pago set created_at = now() - interval '2 days', procesado_at = case when procesado_at is not null then now() - interval '1 day' end where negocio_id = n;
  a := pg_temp.cobro(n, 69900, '{"concepto":"PLAN","plan_codigo_nuevo":"ESSENTIAL","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(a, '7780001', 'RECHAZADO');
  b := pg_temp.cobro(n, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(b, '7780002', 'APROBADO');
  r := pg_temp.aplicar(a, '7780003', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION' and (select plan_codigo from public.suscripcion where negocio_id = n) = 'STUDIO' and pg_temp.docs(a) = 0,
    'P1 · un cobro obsoleto no degrada el plan');
  -- Control: una compra legítima posterior (creada después de pagada la anterior) NO es doble cobro
  update public.pago set created_at = now() - interval '2 days', procesado_at = case when procesado_at is not null then now() - interval '1 day' end where negocio_id = n;
  a := pg_temp.cobro(n, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(a, '7780004', 'RECHAZADO');
  r := pg_temp.aplicar(a, '7780005', 'APROBADO');
  perform pg_temp.ok((r->>'procesado')::boolean and pg_temp.docs(a) = 1, 'P1 · una renovación legítima posterior se procesa');
  -- Cargo adicional sobre un cobro ya reembolsado en parte
  update public.pago set estado = 'REEMBOLSADO_PARCIAL' where id = b;
  r := pg_temp.aplicar(b, '7780009', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'DOBLE_COBRO_EN_REVISION', 'P1 · segundo cargo sobre un cobro reembolsado');
end $$;

-- Auditoría: emisión congelada, nota con el IVA de la factura, canal de correo, perfil solo Colombia, numeración
do $$
declare n uuid := pg_temp.f('neg'); su uuid := pg_temp.f('super'); d uuid := pg_temp.f('dueno'); p uuid; doc public.documento_fiscal; r jsonb; r2 jsonb; antes bigint; nc public.documento_fiscal;
begin
  perform pg_temp.como(su);
  perform public.fiscal_admin_control(null, false, 'reanudar para las pruebas');
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"18760000002","prefijo":"AUD","desde":1,"hasta":100,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'resolución de prueba');
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null;
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7790001', 'APROBADO');
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  select siguiente into antes from public.resolucion_fiscal where activa and entorno = 'SANDBOX' and tipo = 'FACTURA';
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias', false);
  perform pg_temp.ok((r->>'ok')::boolean and (select siguiente from public.resolucion_fiscal where activa and entorno = 'SANDBOX' and tipo = 'FACTURA') = antes
    and (select numero is null and proveedor is null from public.documento_fiscal where id = doc.id), 'P2 · el ensayo no consume número ni fija proveedor');
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias', true);
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"PENDIENTE","reintentar_en_seg":0}');
  perform pg_temp.como(d);
  perform public.perfil_fiscal_guardar(n, jsonb_build_object('tipo_persona', 'JURIDICA', 'tipo_documento', 'NIT', 'numero', '900123456', 'dv', public.fiscal_nit_dv('900123456'), 'razon_social', 'Nombre Cambiado SAS', 'email_facturacion', 'otro@t.co'));
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() where id = doc.id;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r2 := public.fiscal_preparar(doc.id, doc.lease_token, 'matias', true);
  perform pg_temp.ok(r2->'emision' = r->'emision', 'P2 · el reenvío usa exactamente la misma emisión');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{"send_email":1}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"VALIDADA","cufe":"cufe-auditoria-1"}');
  perform pg_temp.como(su);
  perform public.fiscal_admin_concepto('MI_MARCA', '{"tratamiento_iva":"GRAVADO","tarifa_iva":"19","precio_incluye_iva":true,"momento_emision":"AL_PAGO","aprobado":true,"aprobado_por":"CONTADOR PRUEBA","evidencia":"cambio posterior","vigente_desde":"2026-01-01"}', 'cambio de matriz de prueba');
  perform pg_temp.sistema();
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-AUD', 29900, 'CONFIRMADO', null, null, '7790001');
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null where pago_id <> p;
  select * into nc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(nc.id, nc.lease_token, 'matias', true);
  perform pg_temp.ok(r->'emision'->'lineas'->0->>'tratamiento_iva' = 'EXCLUIDO' and (r->'emision'->'totales'->>'impuesto')::numeric = 0, 'P2 · la nota usa el impuesto de la factura');
  perform pg_temp.como(d);
  begin perform public.fiscal_reenviar_correo(doc.id); raise exception 'FALLA: reenvío sin canal';
  exception when others then if sqlerrm not like '%SIN_CANAL_DE_REENVIO%' then raise; end if; end;
  perform pg_temp.sistema();
  perform public.fiscal_registrar_canal('proveedor', 'SANDBOX');
  perform pg_temp.ok((select correo_estado from public.documento_fiscal where id = doc.id) = 'POR_PROVEEDOR', 'P2 · canal proveedor registrado');
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"OTRA","prefijo":"AUD","desde":1,"hasta":100,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'resolución solapada');
        raise exception 'FALLA: numeración solapada';
  exception when others then if sqlerrm not like '%NUMERACION_YA_USADA%' then raise; end if; end;
  perform public.fiscal_admin_control(true, null, 'exigir perfil en prueba');
  perform pg_temp.sistema();
  delete from public.perfil_fiscal_negocio where negocio_id = pg_temp.f('neg2');
  p := pg_temp.cobro(pg_temp.f('neg2'), 100, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}');
  perform pg_temp.ok(not public.fiscal_pago_puede_cobrarse(p), 'perfil exigido en Colombia');
  update public.negocio set pais_codigo = 'MX' where id = pg_temp.f('neg2');
  update public.suscripcion set pais_codigo = 'MX' where negocio_id = pg_temp.f('neg2');
  perform pg_temp.ok(public.fiscal_pago_puede_cobrarse(p), 'P2 · fuera de Colombia no se bloquea el pago');
  update public.negocio set pais_codigo = 'CO' where id = pg_temp.f('neg2');
  update public.suscripcion set pais_codigo = 'CO' where negocio_id = pg_temp.f('neg2');
end $$;

-- Reauditoría REQ-213a02: F1-F10
do $$
declare n uuid := pg_temp.f('neg'); su uuid := pg_temp.f('super'); d uuid := pg_temp.f('dueno'); p uuid; doc public.documento_fiscal; r jsonb; v text; v_num bigint; k int;
  perfil jsonb := jsonb_build_object('tipo_persona', 'JURIDICA', 'tipo_documento', 'NIT', 'numero', '900123456', 'dv', public.fiscal_nit_dv('900123456'), 'email_facturacion', 'f1@t.co');
begin
  perform pg_temp.como(su);
  perform public.fiscal_admin_control(false, false, 'sin exigir perfil en estas pruebas');
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null;
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7800001', 'APROBADO');
  -- F1 · "datos inválidos": se corrige tras confirmar que no existe
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  perform public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"REVISION_MANUAL","motivo":"DATOS_INVALIDOS","sin_documento":true}');
  select numero into v_num from public.documento_fiscal where id = doc.id;
  perform pg_temp.como(d);
  perform public.perfil_fiscal_guardar(n, perfil || '{"razon_social":"Nombre Corregido SAS"}');
  perform pg_temp.como(su);
  v := public.fiscal_admin_reintentar(doc.id, 'datos corregidos por el dueño');
  perform pg_temp.ok(v = 'INCIERTA' and (select regenerar from public.documento_fiscal where id = doc.id), 'F1 · primero confirma consultando');
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"PENDIENTE","reintentar_en_seg":0}');
  perform pg_temp.ok((select estado = 'PENDIENTE' and emision is null and numero = v_num and not regenerar from public.documento_fiscal where id = doc.id)
    and exists (select 1 from public.documento_fiscal_evento where documento_id = doc.id and tipo = 'EMISION_ANTERIOR'), 'F1 · confirmado ausente: se regenera conservando número e historial');
  update public.documento_fiscal set proximo_intento = now() where id = doc.id;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(r->'emision'->'adquirente'->>'razon_social' = 'Nombre Corregido SAS' and (r->'emision'->>'numero')::bigint = v_num, 'F1 · la nueva emisión lleva la corrección');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  -- Un resultado desconocido NO permite liberar el número
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"REVISION_MANUAL","motivo":"desconocido"}');
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_liberar_numero(doc.id, 'intento con resultado desconocido'); raise exception 'FALLA: liberó un número incierto';
  exception when others then if sqlerrm not like '%DOCUMENTO_PUEDE_EXISTIR_EN_PROVEEDOR%' then raise; end if; end;
  begin update public.documento_fiscal set numero = null where id = doc.id; raise exception 'FALLA: quitó el número a mano';
  exception when others then if sqlerrm not like '%DOCUMENTO_NUMERO_INMUTABLE%' then raise; end if; end;
  -- F2 · rechazo DIAN con la resolución ya reemplazada
  v := public.fiscal_admin_reintentar(doc.id, 'consultar el envío desconocido');
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"RECHAZADA","motivo":"prueba","cufe":"cufe-rechazado-f2"}');
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_liberar_numero(doc.id, 'resolución todavía vigente'); raise exception 'FALLA: liberó con resolución vigente';
  exception when others then if sqlerrm not like '%RESOLUCION_AUN_VIGENTE%' then raise; end if; end;
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"18760000003","prefijo":"AUE","desde":1,"hasta":100,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'reemplazo de resolución');
  perform public.fiscal_admin_reintentar(doc.id, 'reintento tras el rechazo DIAN');
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() where id = doc.id;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(r->>'motivo' = 'RESOLUCION_DEL_NUMERO_NO_VIGENTE', 'F2 · el número viejo no se transmite');
  perform pg_temp.como(d);
  begin perform public.fiscal_admin_liberar_numero(doc.id, 'el dueño no puede liberar'); raise exception 'FALLA: dueño liberó';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform pg_temp.como(su);
  perform public.fiscal_admin_liberar_numero(doc.id, 'resolución anterior reemplazada');
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(r->'emision'->>'prefijo' = 'AUE' and exists (select 1 from public.documento_fiscal_evento where documento_id = doc.id and tipo = 'NUMERO_LIBERADO'),
    'F2 · número liberado con historial; toma el de la resolución activa');
  -- F4 · canal proveedor: lo que no se transmitió pidiendo correo no se marca como enviado
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{"send_email":0}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"VALIDADA","cufe":"cufe-f4-000001"}');
  perform public.fiscal_registrar_canal('proveedor', 'SANDBOX');
  perform pg_temp.ok((select correo_estado from public.documento_fiscal where id = doc.id) = 'PENDIENTE', 'F4 · sin petición de correo no queda POR_PROVEEDOR');
  update public.documento_fiscal set payload_enviado = '{"document":{"generalInformation":{"acquirerEmail":"a@t.co"}}}' where id = doc.id;
  perform public.fiscal_registrar_canal('proveedor', 'SANDBOX');
  perform pg_temp.ok((select correo_estado from public.documento_fiscal where id = doc.id) = 'POR_PROVEEDOR', 'F4 · con petición de correo sí');
  -- F3 · cada reenvío es una solicitud nueva
  perform public.fiscal_registrar_canal('resend', 'SANDBOX');
  update public.documento_fiscal set correo_estado = 'ENVIADO', correo_at = now() - interval '1 hour' where id = doc.id;
  perform pg_temp.como(d);
  perform public.fiscal_reenviar_correo(doc.id);
  perform pg_temp.ok((select correo_solicitud = 1 and correo_intentos = 0 from public.documento_fiscal where id = doc.id), 'F3 · el reenvío cambia la clave de idempotencia');
  -- F5 · turno de revisión de reintegros
  perform pg_temp.sistema();
  select count(*) into k from public.fiscal_reintegros_por_revisar('SANDBOX', 100) x where x.cobro_id = p and x.transaccion = '7800001';
  perform pg_temp.ok(k = 1 and (select count(*) from public.fiscal_reintegros_por_revisar('SANDBOX', 100) x where x.cobro_id = p) = 0, 'F5 · cada factura entra una vez por turno');
  -- F6 · cada caso se avisa una sola vez
  perform pg_temp.ok((select count(*) from public.pago_revision_tomar_avisos(200)) > 0 and (select count(*) from public.pago_revision_tomar_avisos(200)) = 0, 'F6 · aviso único por caso');
  -- F7 · reabrir un rechazo no levanta una suspensión por infracción ni revive cobros viejos
  update public.pago set created_at = now() - interval '2 days', procesado_at = case when procesado_at is not null then now() - interval '1 day' end where negocio_id = n;
  update public.pago set estado = 'RECHAZADO', metadata = metadata || '{"cerrado_por":"prueba"}' where negocio_id = n and estado = 'PENDIENTE';
  p := pg_temp.cobro(n, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(p, '7810001', 'RECHAZADO');
  update public.suscripcion set estado = 'SUSPENDIDA', suspendido_causa = 'INFRACCION' where negocio_id = n;
  r := pg_temp.aplicar(p, '7810002', 'APROBADO');
  perform pg_temp.aplicar(p, '7810002', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'PAGO_TARDIO_EN_REVISION' and (select estado from public.suscripcion where negocio_id = n) = 'SUSPENDIDA' and pg_temp.docs(p) = 0
    and (select count(*) from public.pago_revision where pago_id = p) = 1, 'F7/F8 · suspensión por infracción intacta, un solo caso');
  update public.suscripcion set estado = 'ACTIVA', suspendido_causa = null where negocio_id = n;
  p := pg_temp.cobro(n, 50000, '{"concepto":"ADS_RECARGA","monto_recarga":50000,"paquete_id":"viejo"}');
  perform pg_temp.aplicar(p, '7820001', 'RECHAZADO');
  update public.pago set created_at = now() - interval '8 days' where id = p;
  r := pg_temp.aplicar(p, '7820002', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'PAGO_TARDIO_EN_REVISION' and (select detalle->>'motivo' from public.pago_revision where pago_id = p) = 'COBRO_ANTIGUO', 'F7 · cobro antiguo a revisión');
  -- F9 · medio de pago no previsto
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}');
  perform public.aplicar_evento_pago(p, '7830001', 'APROBADO', '{"payment_type_id":"medio_nuevo","transaction_amount":29900,"live_mode":false}');
  perform pg_temp.ok((select not aprobado from public.medio_pago_fiscal where tipo_pasarela = 'medio_nuevo'), 'F9 · el medio nuevo aparece sin aprobar para clasificarlo');
  -- F10 · mejora anterior a la 219
  perform pg_temp.ok(public._fiscal_concepto(jsonb_populate_record(null::public.pago, jsonb_build_object('tipo', 'SUSCRIPCION', 'cuenta_cobro', 'PLATAFORMA', 'negocio_id', n,
    'pasarela', 'MERCADOPAGO', 'metadata', '{"plan_codigo_nuevo":"STUDIO"}'::jsonb))) = 'UPGRADE', 'F10 · mejora antigua sin concepto');
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, id_transaccion_pasarela, metadata)
  values (n, 'SUSCRIPCION', 1000, 'APROBADO', 'MERCADOPAGO', 'SANDBOX', '7840001', '{"concepto":"ALGO_NUEVO"}');
  perform pg_temp.ok((public.fiscal_alertas('SANDBOX')->>'sin_clasificar')::int >= 1, 'F10 · los cobros sin clasificar se alertan');
end $$;

-- Reauditoría REQ-f7a5aa: disputa → reintegro, país al preparar, vínculo verificado, resolución y referencia repetida
do $$
declare n uuid := pg_temp.f('neg'); su uuid := pg_temp.f('super'); d uuid := pg_temp.f('dueno'); p uuid; p2 uuid; doc public.documento_fiscal; r jsonb;
begin
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null;
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7900001', 'APROBADO');
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  perform public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"VALIDADA","cufe":"cufe-disputa-001"}');
  update public.pago set estado = 'EN_DISPUTA' where id = p;
  perform public.fiscal_registrar_reembolso(p, 'MERCADOPAGO', 'R-DISP', 10000, 'CONFIRMADO', null, null, '7900001');
  perform pg_temp.ok((select count(*) = 1 and min(total) = 10000 from public.documento_fiscal where pago_id = p and tipo = 'NOTA_CREDITO'), 'P2 · reintegro tras disputa genera la nota');
  -- Contracargo sin reintegro informado: solo con caso resuelto como nota crédito
  p2 := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p2, '7900002', 'APROBADO');
  update public.pago set estado = 'EN_DISPUTA' where id = p2;
  perform public.pago_revision_abrir(p2, 'CONTRACARGO', '7900002', '{}');
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_confirmar_reembolso(p2, 29900, 'CB-0001', 'contracargo sin decisión todavía'); raise exception 'FALLA: nota sin decisión';
  exception when others then if sqlerrm not like '%SOLO_PARA_COBROS_POR_TRANSFERENCIA%' then raise; end if; end;
  perform public.pago_revision_resolver((select id from public.pago_revision where pago_id = p2 and tipo = 'CONTRACARGO'), 'NOTA_CREDITO', 'contracargo perdido en la pasarela');
  perform public.fiscal_admin_confirmar_reembolso(p2, 29900, 'CB-0001', 'contracargo perdido en la pasarela');
  begin perform public.fiscal_admin_confirmar_reembolso(p2, 1, 'CB-0001', 'misma referencia otra vez'); raise exception 'FALLA: referencia repetida aceptada';
  exception when others then if sqlerrm not like '%REFERENCIA_YA_REGISTRADA%' then raise; end if; end;
  perform pg_temp.sistema();
  perform pg_temp.ok(public.fiscal_registrar_reembolso(p2, 'MERCADOPAGO', 'R-TARDE', 29900, 'CONFIRMADO', null, null, '7900002') is null
    and (select count(*) from public.reembolso_fiscal where pago_id = p2) = 1, 'P2 · el aviso posterior no duplica el reintegro manual');
  -- País al preparar
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}');
  update public.suscripcion set pais_codigo = 'MX' where negocio_id = n;
  perform pg_temp.aplicar(p, '7900003', 'APROBADO');
  update public.suscripcion set pais_codigo = 'CO' where negocio_id = n;
  perform pg_temp.como(su);
  perform public.fiscal_admin_reintentar((select id from public.documento_fiscal where pago_id = p), 'reintento de adquirente extranjero');
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null where pago_id <> p;
  select * into doc from public.fiscal_tomar('matias', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'matias');
  perform pg_temp.ok(doc.pago_id = p and r->>'motivo' = 'ADQUIRENTE_FUERA_DE_COLOMBIA', 'P3 · un extranjero no se emite al reintentar');
  -- Vínculo verificado por una persona
  p := pg_temp.cobro(n, 29900, '{"concepto":"MI_MARCA","addon_codigo":"MI_MARCA","meses":1}'); perform pg_temp.aplicar(p, '7900004', 'APROBADO');
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null where pago_id <> p;
  select * into doc from public.fiscal_tomar('yabi', 'SANDBOX', 1);
  perform public.fiscal_preparar(doc.id, doc.lease_token, 'yabi');
  perform public.fiscal_marcar_transmision(doc.id, doc.lease_token, '{}');
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"REVISION_MANUAL","motivo":"YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA"}');
  perform pg_temp.como(d);
  begin perform public.fiscal_admin_vincular_documento(doc.id, 'uid-ajeno', 'el dueño no puede vincular'); raise exception 'FALLA: dueño vinculó';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform pg_temp.como(su);
  perform public.fiscal_admin_vincular_documento(doc.id, 'uid-verificado-1', 'verificado en el portal de Yabi');
  perform pg_temp.ok((select estado = 'INCIERTA' and proveedor_ref = 'uid-verificado-1' from public.documento_fiscal where id = doc.id), 'P2 · vínculo verificado vuelve a consulta');
  -- Consecutivo ajeno: salida auditada que toma otro número
  update public.documento_fiscal set proximo_intento = now() where id = doc.id;
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null where id <> doc.id;
  perform pg_temp.sistema();
  select * into doc from public.fiscal_tomar('yabi', 'SANDBOX', 1);
  perform public.fiscal_resultado(doc.id, doc.lease_token, '{"estado":"REVISION_MANUAL","motivo":"YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA"}');
  perform pg_temp.como(d);
  begin perform public.fiscal_admin_descartar_consecutivo(doc.id, 'uid-de-otro', 'el dueño no puede descartar'); raise exception 'FALLA: dueño descartó';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_descartar_consecutivo(doc.id, 'uid-verificado-1', 'identificador propio por error'); raise exception 'FALLA: descartó el propio';
  exception when others then if sqlerrm not like '%ES_EL_DOCUMENTO_PROPIO%' then raise; end if; end;
  perform pg_temp.sistema();
  update public.documento_fiscal set ref_manual = false where id = doc.id;
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_descartar_consecutivo(doc.id, 'uid-de-otro', 'hay identificador del proveedor'); raise exception 'FALLA: abandonó un documento propio';
  exception when others then if sqlerrm not like '%YA_TIENE_IDENTIFICADOR_DEL_PROVEEDOR%' then raise; end if; end;
  perform pg_temp.sistema();
  update public.documento_fiscal set ref_manual = true where id = doc.id;
  perform pg_temp.como(su);
  perform public.fiscal_admin_descartar_consecutivo(doc.id, 'uid-de-otro', 'verificado: el número es de otro documento');
  perform pg_temp.ok((select detalle->>'identificador_anterior' = 'uid-verificado-1' from public.documento_fiscal_evento where documento_id = doc.id and tipo = 'CONSECUTIVO_AJENO'),
    'F1 · el historial conserva el identificador anterior');
  perform pg_temp.sistema();
  update public.documento_fiscal set proximo_intento = now() where id = doc.id;
  select * into doc from public.fiscal_tomar('yabi', 'SANDBOX', 1);
  r := public.fiscal_preparar(doc.id, doc.lease_token, 'yabi');
  perform pg_temp.ok((r->>'ok')::boolean and exists (select 1 from public.documento_fiscal_evento e where e.documento_id = doc.id and e.tipo = 'CONSECUTIVO_AJENO'
    and (e.detalle->>'numero')::bigint < (r->'emision'->>'numero')::bigint), 'F1 · consecutivo ajeno: historial y número siguiente');
  -- Contracargo posterior a un reintegro parcial: se puede acreditar el saldo, nunca más
  update public.documento_fiscal set proximo_intento = now() + interval '1 day', lease_hasta = null, lease_token = null;
  p2 := (select pago_id from public.documento_fiscal where cufe = 'cufe-disputa-001');
  perform public.pago_revision_abrir(p2, 'CONTRACARGO', 'SEGUNDO-CARGO', '{}');
  perform pg_temp.como(su);
  perform public.pago_revision_resolver((select id from public.pago_revision where pago_id = p2 and id_transaccion = 'SEGUNDO-CARGO'), 'NOTA_CREDITO', 'disputa de un segundo cargo');
  begin perform public.fiscal_admin_confirmar_reembolso(p2, 100, 'CB-AJENO', 'disputa de otra transacción'); raise exception 'FALLA: nota por otra transacción';
  exception when others then if sqlerrm not like '%SOLO_PARA_COBROS_POR_TRANSFERENCIA%' then raise; end if; end;
  perform pg_temp.sistema();
  perform public.pago_revision_abrir(p2, 'CONTRACARGO', '7900001', '{}');
  perform pg_temp.como(su);
  perform public.pago_revision_resolver((select id from public.pago_revision where pago_id = p2 and tipo = 'CONTRACARGO' and id_transaccion = '7900001'), 'NOTA_CREDITO', 'contracargo del saldo restante');
  begin perform public.fiscal_admin_confirmar_reembolso(p2, 29900, 'CB-EXCESO', 'supera lo que queda por acreditar'); raise exception 'FALLA: excedió';
  exception when others then if sqlerrm not like '%REEMBOLSO_EXCEDE_EL_COBRO%' then raise; end if; end;
  perform public.fiscal_admin_confirmar_reembolso(p2, 19900, 'CB-SALDO', 'contracargo del saldo restante');
  perform pg_temp.ok((select count(*) = 2 and sum(total) = 29900 from public.documento_fiscal where pago_id = p2 and tipo = 'NOTA_CREDITO'), 'F2 · parcial más contracargo suman la factura');
  perform pg_temp.como(su);
  begin perform public.fiscal_admin_confirmar_reembolso(p2, 1, 'CB-OTRA', 'segundo registro manual'); raise exception 'FALLA: dos registros manuales';
  exception when others then if sqlerrm not like '%YA_HAY_REINTEGRO_MANUAL%' and sqlerrm not like '%REEMBOLSO_EXCEDE%' then raise; end if; end;
  perform pg_temp.sistema();
  perform public.fiscal_registrar_reembolso(p2, 'MERCADOPAGO', 'R-DISP', 10000, 'CONFIRMADO', null, null, '7900001');
  perform pg_temp.ok(not exists (select 1 from public.pago_revision where pago_id = p2 and tipo = 'REEMBOLSO_EXTERNO'), 'F3 · releer un reintegro ya registrado no abre casos');
  perform pg_temp.como(su);
  -- Corregir una resolución sin uso
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"ERRADA","prefijo":"ERR","desde":1,"hasta":10,"vigente_desde":"2026-01-01","vigente_hasta":"2026-02-01"}', 'captura con error');
  perform public.fiscal_admin_resolucion('{"entorno":"SANDBOX","tipo":"FACTURA","numero_resolucion":"ERRADA","prefijo":"ERR","desde":1,"hasta":50,"vigente_desde":"2026-01-01","vigente_hasta":"2028-12-31"}', 'corrección de la captura');
  perform pg_temp.ok((select hasta = 50 and activa from public.resolucion_fiscal where numero_resolucion = 'ERRADA'), 'P3 · resolución sin uso corregible');
end $$;

-- Mediación resuelta que después pasa a contracargo
do $$
declare n uuid := pg_temp.f('neg'); su uuid := pg_temp.f('super'); p uuid; caso uuid;
begin
  perform pg_temp.sistema();
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, id_transaccion_pasarela, metadata)
  values (n, 'SUSCRIPCION', 15000, 'APROBADO', 'MERCADOPAGO', 'SANDBOX', '7960001', '{"concepto":"MI_MARCA"}') returning id into p;
  perform public.pago_revision_abrir(p, 'CONTRACARGO', '7960001', '{"estado":"in_mediation"}');
  perform pg_temp.como(su);
  select id into caso from public.pago_revision where pago_id = p;
  perform public.pago_revision_resolver(caso, 'SIN_ACCION', 'la mediación parecía cerrada');
  perform pg_temp.sistema();
  perform public.pago_revision_tomar_avisos(200);
  perform pg_temp.ok(public.pago_revision_abrir(p, 'CONTRACARGO', '7960001', '{"estado":"in_mediation"}') is null
    and (select estado from public.pago_revision where id = caso) = 'RESUELTO', 'P2 · repetir la mediación no reabre');
  perform pg_temp.ok(public.pago_revision_abrir(p, 'CONTRACARGO', '7960001', '{"estado":"charged_back"}') = caso, 'P2 · el contracargo devuelve el mismo caso');
  perform pg_temp.ok((select estado = 'ABIERTO' and decision is null and avisado_at is null from public.pago_revision where id = caso), 'P2 · el contracargo reabre y vuelve a avisar');
  perform pg_temp.ok((select detalle->>'decision_anterior' = 'SIN_ACCION' from public.pago_revision_evento where revision_id = caso and accion = 'REABIERTO'),
    'P2 · la decisión anterior queda en el historial');
  perform pg_temp.como(su);
  perform public.pago_revision_resolver(caso, 'NOTA_CREDITO', 'contracargo perdido confirmado');
  perform pg_temp.sistema();
  perform pg_temp.ok(public.pago_revision_abrir(p, 'CONTRACARGO', '7960001', '{"estado":"charged_back"}') is null
    and (select estado from public.pago_revision where id = caso) = 'RESUELTO', 'P2 · repetir el contracargo no reabre');
  perform pg_temp.como(su);
  perform public.fiscal_admin_confirmar_reembolso(p, 5000, 'CB-REAB-1', 'contracargo parcial confirmado');
  begin perform public.fiscal_admin_confirmar_reembolso(p, 5000, 'CB-REAB-2', 'segundo registro con saldo'); raise exception 'FALLA: dos registros manuales con saldo';
  exception when others then if sqlerrm not like '%YA_HAY_REINTEGRO_MANUAL%' then raise; end if; end;
  perform pg_temp.sistema();
  perform pg_temp.ok(public.fiscal_alerta_reservar('') = false and public.fiscal_alerta_reservar('a') and not public.fiscal_alerta_reservar('a'),
    'P3 · la misma situación avisa una sola vez');
  perform pg_temp.ok(public.fiscal_alerta_reservar('b'), 'P3 · un cambio de asuntos avisa enseguida');
  update public.facturacion_control set alerta_at = now() - interval '25 hours' where id;
  perform pg_temp.ok(public.fiscal_alerta_reservar('b'), 'P3 · pasado un día se recuerda');
  perform pg_temp.ok(public.fiscal_alerta_reservar('') = false and public.fiscal_alerta_reservar('b'), 'P3 · resuelto y reaparecido avisa');
  perform public.fiscal_alerta_reservar('');
end $$;

-- 44-46, 50 · aislamiento con RLS real
do $$ begin perform pg_temp.como(pg_temp.f('dueno')); end $$;
set local role authenticated;
do $$
declare n uuid := (select v from _f where k = 'neg'); n2 uuid := (select v from _f where k = 'neg2');
begin
  if (select count(*) from public.documento_fiscal where negocio_id = n) = 0 then raise exception 'FALLA: el dueño no ve sus facturas'; end if;
  if (select count(*) from public.documento_fiscal where negocio_id = n2) <> 0 then raise exception 'FALLA 44: ve facturas ajenas'; end if;
  begin perform payload_enviado from public.documento_fiscal limit 1; raise exception 'FALLA: columna sensible visible';
  exception when insufficient_privilege then null; end;
  begin update public.documento_fiscal set estado = 'VALIDADA'; raise exception 'FALLA: escritura directa';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.resolucion_fiscal) + (select count(*) from public.pago_revision) <> 0 then raise exception 'FALLA: ve configuración de la plataforma'; end if;
  begin perform public.fiscal_tomar('matias', 'SANDBOX'); raise exception 'FALLA: ejecutó el worker';
  exception when insufficient_privilege then null; end;
  begin perform public.fiscal_registrar_reembolso(gen_random_uuid(), 'ADMIN', 'x', 1, 'CONFIRMADO'); raise exception 'FALLA: registró reembolso';
  exception when insufficient_privilege then null; end;
  begin perform public.aplicar_evento_pago(gen_random_uuid(), '1', 'APROBADO'); raise exception 'FALLA: aplicó un pago';
  exception when insufficient_privilege then null; end;
  begin perform public.fiscal_reintegros_por_revisar('SANDBOX', 1); raise exception 'FALLA: leyó turnos de reintegros';
  exception when insufficient_privilege then null; end;
  begin perform public.pago_revision_tomar_avisos(1); raise exception 'FALLA: consumió avisos';
  exception when insufficient_privilege then null; end;
  begin perform public.fiscal_alerta_reservar('x'); raise exception 'FALLA: silenció alertas';
  exception when insufficient_privilege then null; end;
  begin perform public.fiscal_admin_liberar_numero(gen_random_uuid(), 'intento del dueño'); raise exception 'FALLA: liberó número';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' then raise; end if; end;
  raise notice 'OK 44/46/50: aislamiento, columnas y funciones internas cerradas';
end $$;
reset role;
do $$ begin perform pg_temp.como(pg_temp.f('staff')); end $$;
set local role authenticated;
do $$
begin
  if (select count(*) from public.documento_fiscal) + (select count(*) from public.perfil_fiscal_negocio) <> 0 then raise exception 'FALLA 45: un tercero ve datos fiscales'; end if;
  raise notice 'OK 45: quien no es dueño no ve nada';
end $$;
reset role;
set local role anon;
do $$
begin
  begin perform 1 from public.documento_fiscal; raise exception 'FALLA: anon lee';
  exception when insufficient_privilege then raise notice 'OK anon sin acceso'; end;
end $$;
reset role;

-- Prorrata de mejora: precio del país y ciclo anual real
do $$
declare n uuid := pg_temp.f('neg2'); p public.pago; v_meses int;
begin
  update public.suscripcion set estado = 'ACTIVA', plan_codigo = 'ESSENTIAL', ciclo = 'ANUAL', fecha_proximo_cobro = now() + interval '200 days', activacion_manual = false where negocio_id = n;
  update public.negocio set estado = 'ACTIVO' where id = n;
  update public.pago set estado = 'RECHAZADO' where negocio_id = n and tipo = 'SUSCRIPCION' and estado = 'PENDIENTE';
  select anual_meses_pagados into v_meses from public.pais where codigo = 'CO';
  perform pg_temp.como(pg_temp.f('otro'));
  p := public.solicitar_upgrade_plan(n, 'STUDIO');
  perform pg_temp.ok(p.monto = round((139900 - 69900) * v_meses * 200 / 365.0) and p.metadata->>'concepto' = 'UPGRADE', 'MP-5 · prorrata anual: ' || p.monto);
end $$;

-- Disputa resuelta a favor: no vuelve a entregar plan ni créditos
do $$
declare n uuid := pg_temp.f('neg2'); p uuid; r jsonb; f1 timestamptz; lotes int;
begin
  perform pg_temp.sistema();
  update public.suscripcion set estado = 'TRIAL', activacion_manual = false, suspendido_causa = null, prueba_fin = now() + interval '1 day' where negocio_id = n;
  p := pg_temp.cobro(n, 139900, '{"concepto":"PLAN","plan_codigo_nuevo":"STUDIO","ciclo":"MENSUAL"}');
  perform pg_temp.aplicar(p, 'DISP-1', 'APROBADO');
  select fecha_proximo_cobro into f1 from public.suscripcion where negocio_id = n;
  perform public.pago_registrar_disputa(p, 'DISP-1', 'in_mediation');
  r := pg_temp.aplicar(p, 'DISP-1', 'APROBADO');
  perform pg_temp.ok(r->>'motivo' = 'DISPUTA_RESUELTA_SIN_REAPLICAR' and (select estado from public.pago where id = p) = 'APROBADO', 'P1 · la disputa se cierra y el cobro vuelve a aprobado');
  perform pg_temp.ok((select fecha_proximo_cobro from public.suscripcion where negocio_id = n) = f1, 'P1 · el periodo no se vuelve a sumar');
  perform pg_temp.aplicar(p, 'DISP-1', 'APROBADO');
  perform pg_temp.ok((select fecha_proximo_cobro from public.suscripcion where negocio_id = n) = f1 and pg_temp.docs(p) <= 1, 'P1 · aviso repetido sin efecto ni segunda factura');
end $$;

rollback;
