-- Pruebas de 244: Mercado Pago solo para cobros de barbería (cuenta propia); TAWILSTACK solo con Bold.
-- Se corre dentro de una transacción con ROLLBACK (ver correr_244.sh). Base LOCAL únicamente.
grant select, insert, update, delete on all tables in schema public to service_role;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000044a1', 'dueno244@t.l', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000044a2', 'dueno244b@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values
  ('00000000-0000-0000-0000-0000000044a1', 'D'), ('00000000-0000-0000-0000-0000000044a2', 'D2') on conflict (id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo, sena_pct) values
  ('00000000-0000-0000-0000-0000000044b1', '00000000-0000-0000-0000-0000000044a1', 'Con MP', 'con-mp-244', 'Cali', 'CO', 20),
  ('00000000-0000-0000-0000-0000000044b2', '00000000-0000-0000-0000-0000000044a2', 'Sin MP', 'sin-mp-244', 'Cali', 'CO', 20);
update public.suscripcion set estado = 'ACTIVA' where negocio_id in ('00000000-0000-0000-0000-0000000044b1','00000000-0000-0000-0000-0000000044b2');

-- 1. La barbería conecta su cuenta (ya no está bloqueada).
select public.conexion_guardar('00000000-0000-0000-0000-0000000044b1', '00000000-0000-0000-0000-0000000044a1', '987654321', 'SANDBOX',
  'v1.iv.tag.datos', 'v1.iv.tag.refresh', now() + interval '180 days', 'offline_access read write');
do $$ begin
  if not public.negocio_cobra_con_mercadopago('00000000-0000-0000-0000-0000000044b1') then raise exception 'FALLA 244: conexión no vigente'; end if;
  if public.negocio_cobra_con_mercadopago('00000000-0000-0000-0000-0000000044b2') then raise exception 'FALLA 244: negocio sin cuenta figura conectado'; end if;
  if not public.negocio_cobra_en_linea('00000000-0000-0000-0000-0000000044b1') then raise exception 'FALLA 244: con MP debería cobrar en línea'; end if;
  if public.negocio_cobra_en_linea('00000000-0000-0000-0000-0000000044b2') then raise exception 'FALLA 244: sin medios no cobra en línea'; end if;
  raise notice 'OK 244: conexión por barbería y cobra_en_linea';
end $$;

-- 2. Cobro de barbería por MP: va a la cuenta de ESA barbería, sin comisión retenida.
do $$ declare p public.pago; begin
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela)
  values ('00000000-0000-0000-0000-0000000044b1', 'GIFT_CARD', 30000, 'PENDIENTE', 'MERCADOPAGO') returning * into p;
  if p.cuenta_cobro <> 'NEGOCIO' or p.conexion_pago_id is null then raise exception 'FALLA 244: el cobro no quedó en la cuenta de la barbería'; end if;
  if p.marketplace_fee <> 0 then raise exception 'FALLA 244: se retuvo comisión (debe ser 0)'; end if;
  raise notice 'OK 244: cobro de barbería por Mercado Pago → cuenta NEGOCIO, fee 0';
end $$;

-- 3. Sin cuenta conectada no se cobra (nunca cae en la cuenta de StylerNow).
do $$ begin
  begin
    insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000044b2', 'GIFT_CARD', 30000, 'PENDIENTE', 'MERCADOPAGO');
    raise exception 'FALLA 244: cobró sin cuenta de la barbería';
  exception when others then if sqlerrm not like '%NEGOCIO_SIN_CUENTA_PAGO%' then raise; end if; end;
  raise notice 'OK 244: sin cuenta de la barbería no hay cobro';
end $$;

-- 4. Lo de TAWILSTACK nunca por Mercado Pago.
do $$ declare t text; begin
  foreach t in array array['SUSCRIPCION','PAQUETE_CONVERSACIONES_WHATSAPP'] loop
    begin
      insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000044b1', t::public.pago_tipo, 50000, 'PENDIENTE', 'MERCADOPAGO');
      raise exception 'FALLA 244: un cobro de TAWILSTACK (%) entró por Mercado Pago', t;
    exception when others then if sqlerrm not like '%MERCADOPAGO_SOLO_COBROS_DE_BARBERIA%' then raise; end if; end;
  end loop;
  -- y por Bold sí
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela) values ('00000000-0000-0000-0000-0000000044b1', 'SUSCRIPCION', 50000, 'PENDIENTE', 'BOLD');
  raise notice 'OK 244: TAWILSTACK solo por Bold';
end $$;

-- 5. Separación contable para el SuperAdmin.
do $$ begin
  begin
    perform * from public.pagos_resumen_por_cuenta(now() - interval '1 day', now() + interval '1 day');
    raise exception 'FALLA 244: el resumen se abrió sin SuperAdmin';
  exception when others then if sqlerrm not like '%NO_AUTORIZADO%' and sqlerrm not like '%permission denied%' then raise; end if; end;
  raise notice 'OK 244: resumen por cuenta restringido';
end $$;

rollback;
