-- Pruebas de 253 (se ejecutan después de wompi_249.sql y de la migración 253, dentro de la misma transacción).
select pg_temp._como('00000000-0000-0000-0000-0000000048a3');
do $$ declare p public.pago; q public.pago; r public.pago; begin
  -- reserva 48d1: total 40.000, anticipo 10.000
  p := public.crear_pago_sena('00000000-0000-0000-0000-0000000048d1');                    -- por defecto: anticipo
  if p.monto <> 10000 then raise exception 'FALLA 253: el anticipo debía ser 10000 y fue %', p.monto; end if;
  q := public.crear_pago_sena('00000000-0000-0000-0000-0000000048d1', 'TOTAL');           -- cambia a total: cobro nuevo por 40000
  if q.monto <> 40000 or q.id = p.id or q.pasarela <> 'WOMPI' or q.metadata->>'tipo_pago' <> 'TOTAL' then raise exception 'FALLA 253: el total mal creado: %', row_to_json(q); end if;
  if (select estado from public.pago where id = p.id) <> 'RECHAZADO' then raise exception 'FALLA 253: el cobro anterior debía quedar descartado'; end if;
  r := public.crear_pago_sena('00000000-0000-0000-0000-0000000048d1', 'TOTAL');           -- repetir no duplica
  if r.id <> q.id then raise exception 'FALLA 253: un segundo intento igual creó otro cobro'; end if;
  raise notice 'OK 253-1: anticipo y total';
end $$;
select pg_temp._rechaza($$select public.crear_pago_sena('00000000-0000-0000-0000-0000000048d1', 'OTRO')$$, 'TIPO_PAGO_INVALIDO');
select pg_temp._como(null, 'postgres');
do $$ declare v numeric; begin
  -- Aprobado el cobro total, el POS descuenta lo realmente pagado (40000), no solo el anticipo.
  update public.pago set estado = 'APROBADO' where reserva_id = '00000000-0000-0000-0000-0000000048d1' and tipo = 'SENA' and monto = 40000 and estado = 'PENDIENTE';
  v := public._anticipo_descontado_reserva('00000000-0000-0000-0000-0000000048d1');
  if v <> 40000 then raise exception 'FALLA 253: el POS debía descontar 40000 y descontó %', v; end if;
  raise notice 'OK 253-2: descuento en POS';
end $$;
do $$ begin
  if (select count(*) from information_schema.routine_privileges where routine_name = 'crear_pago_sena' and grantee in ('PUBLIC','anon')) <> 0 then raise exception 'FALLA 253: permisos de más'; end if;
  if (select count(*) from pg_proc where proname = 'crear_pago_sena') <> 1 then raise exception 'FALLA 253: quedó una sobrecarga'; end if;
  raise notice 'OK 253-3: permisos';
end $$;
