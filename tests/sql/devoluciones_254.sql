-- Pruebas de 254 (después de wompi_249.sql, 253 y la migración 254, en la misma transacción).
select pg_temp._como(null, 'postgres');
do $$ declare p public.pago; v uuid; begin
  p := (select x from public.pago x limit 0);
  insert into public.pago (reserva_id, negocio_id, tipo, monto, estado, pasarela)
    values ('00000000-0000-0000-0000-0000000048d1','00000000-0000-0000-0000-0000000048b1','SENA',10000,'APROBADO','WOMPI') returning * into p;
  v := public._reembolso_crear(p.id, 5000, 50, 'CANCELACION_CLIENTE_VENTANA_PARCIAL', 'CANCELACION_CLIENTE', 'CLIENTE');
  if v is null then raise exception 'FALLA 254: no se creó el reembolso'; end if;
  -- aviso al propietario por correo, push y panel
  if (select count(*) from public.notificacion_outbox where evento = 'NEGOCIO_DEVOLUCION_PENDIENTE' and usuario_id = '00000000-0000-0000-0000-0000000048a1') <> 2 then
    raise exception 'FALLA 254: el propietario debía recibir 2 avisos (EMAIL y PANEL; el push solo con suscripción), recibió %', (select string_agg(canal||':'||estado, ',') from public.notificacion_outbox where evento = 'NEGOCIO_DEVOLUCION_PENDIENTE');
  end if;
  if (select count(*) from public.notificacion_outbox where evento = 'REEMBOLSO_SOLICITADO' and usuario_id = '00000000-0000-0000-0000-0000000048a3') < 1 then raise exception 'FALLA 254: el cliente no fue avisado'; end if;
  create temp table _r254 as select v as id, p.id as pago_id;
  raise notice 'OK 254-1: reembolso y avisos';
end $$;
-- Otro propietario NO ve ni confirma.
select pg_temp._como('00000000-0000-0000-0000-0000000048a2');
do $$ declare n int; begin
  select count(*) into n from public.reembolsos_negocio('PENDIENTES');
  if n <> 0 then raise exception 'FALLA 254: otro negocio vio % devoluciones', n; end if;
end $$;
select pg_temp._rechaza($$select public.reembolso_confirmar_negocio((select id from pg_temp._r254))$$, 'NO_AUTORIZADO');
-- El cliente tampoco.
select pg_temp._como('00000000-0000-0000-0000-0000000048a3');
select pg_temp._rechaza($$select public.reembolso_confirmar_negocio((select id from pg_temp._r254))$$, 'NO_AUTORIZADO');
-- El propietario lista y confirma.
select pg_temp._como('00000000-0000-0000-0000-0000000048a1');
do $$ declare f record; est text; begin
  select * into f from public.reembolsos_negocio('PENDIENTES');
  if f.monto <> 5000 or f.estado <> 'ELEGIBLE' or f.cliente_nombre is null then raise exception 'FALLA 254: lista mal: %', row_to_json(f); end if;
  est := public.reembolso_confirmar_negocio(f.id, 'WOMPI-REF-1');
  if est <> 'REEMBOLSADO' then raise exception 'FALLA 254: estado final %', est; end if;
  if public.reembolso_confirmar_negocio(f.id) <> 'REEMBOLSADO' then raise exception 'FALLA 254: no es idempotente'; end if;
  select * into f from public.reembolsos_negocio('HECHAS');
  if f.referencia <> 'WOMPI-REF-1' or f.confirmado_at is null then raise exception 'FALLA 254: historial mal: %', row_to_json(f); end if;
  raise notice 'OK 254-2: listar y confirmar';
end $$;
select pg_temp._como(null, 'postgres');
do $$ begin
  if (select estado from public.pago where reserva_id = '00000000-0000-0000-0000-0000000048d1' and tipo = 'SENA' and monto = 10000 and estado::text like 'REEMBOLSADO%') is null then raise exception 'FALLA 254: el pago no quedó reembolsado'; end if;
  if (select monto_reembolsado from public.pago where id = (select pago_id from pg_temp._r254)) <> 5000 then raise exception 'FALLA 254: monto reembolsado'; end if;
  if not exists (select 1 from public.notificacion_outbox where evento = 'REEMBOLSO_CONFIRMADO' and usuario_id = '00000000-0000-0000-0000-0000000048a3') then raise exception 'FALLA 254: el cliente no fue avisado de la confirmación'; end if;
  raise notice 'OK 254-3: pago y aviso al cliente';
end $$;
