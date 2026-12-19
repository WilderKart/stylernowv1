-- StylerNow — Migración 253: el cliente puede pagar en línea (Wompi) solo el anticipo o el servicio completo.
--
-- Antes: crear_pago_sena(reserva) cobraba SIEMPRE el anticipo (monto_sena), aunque la pantalla mostrara «Pago total»: Wompi abría con 10.000
-- en vez de 30.000. Ahora la función recibe el tipo de pago (ANTICIPO por defecto, o TOTAL) y la base fija el monto: el navegador solo elige,
-- nunca manda un valor. Un cobro pendiente de otro tipo se reemplaza (el anterior queda RECHAZADO, sin dinero movido).
-- También: lo que el cliente ya pagó por Wompi (anticipo o total) es lo que se descuenta al cobrar la cita en el POS; antes se descontaba
-- siempre el anticipo y quien pagaba todo en línea habría pagado de nuevo la diferencia en el local.

drop function if exists public.crear_pago_sena(uuid);

create or replace function public.crear_pago_sena(p_reserva_id uuid, p_tipo_pago text default 'ANTICIPO')
returns public.pago language plpgsql security definer set search_path = public as $$
declare
  v_cliente uuid := auth.uid();
  v_reserva public.reserva;
  v_pago public.pago;
  v_monto numeric;
  v_tipo text := upper(coalesce(p_tipo_pago, 'ANTICIPO'));
begin
  if v_tipo not in ('ANTICIPO', 'TOTAL') then raise exception 'TIPO_PAGO_INVALIDO'; end if;
  perform public._exigir_operativo_reserva(p_reserva_id);
  perform pg_advisory_xact_lock(hashtextextended('sena:' || p_reserva_id::text, 0));
  if v_cliente is null then raise exception 'NO_AUTENTICADO'; end if;

  select * into v_reserva from public.reserva where id = p_reserva_id and cliente_id = v_cliente;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;

  if exists (select 1 from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'APROBADO') then
    raise exception 'PAGO_YA_PROCESADO';
  end if;
  if v_reserva.estado <> 'PENDIENTE_PAGO' then raise exception 'RESERVA_NO_PAGABLE'; end if;

  -- Monto decidido por la base: el total nunca baja del anticipo ni supera el valor del servicio.
  v_monto := case when v_tipo = 'TOTAL' then greatest(v_reserva.monto_total, v_reserva.monto_sena) else v_reserva.monto_sena end;

  select * into v_pago from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'PENDIENTE' order by created_at desc limit 1;
  if found then
    if v_pago.monto = v_monto then return v_pago; end if;
    -- El cliente cambió de «solo anticipo» a «pago total» (o al revés): el cobro pendiente anterior se descarta.
    update public.pago set estado = 'RECHAZADO' where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'PENDIENTE';
  end if;

  if not public.negocio_cobra_con_wompi(v_reserva.negocio_id) then raise exception 'NEGOCIO_SIN_PAGO_EN_LINEA'; end if;

  insert into public.pago (reserva_id, negocio_id, tipo, monto, estado, pasarela, metadata)
  values (p_reserva_id, v_reserva.negocio_id, 'SENA', v_monto, 'PENDIENTE', 'WOMPI', jsonb_build_object('tipo_pago', v_tipo))
  returning * into v_pago;
  return v_pago;
end $$;
revoke all on function public.crear_pago_sena(uuid, text) from public, anon;
grant execute on function public.crear_pago_sena(uuid, text) to authenticated, service_role;

-- Lo pagado en línea con Wompi cuenta como pago a la cita (igual que una transferencia verificada).
create or replace function public._anticipo_descontado_reserva(p_reserva_id uuid)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare v_total numeric; v_sena numeric; v_pago record; v_wompi numeric;
begin
  select monto_total, monto_sena into v_total, v_sena from public.reserva where id = p_reserva_id;
  if not found then return 0; end if;
  select max(monto) into v_wompi from public.pago
   where reserva_id = p_reserva_id and tipo = 'SENA' and pasarela = 'WOMPI' and estado = 'APROBADO';
  if v_wompi is not null then return least(v_wompi, v_total); end if;
  select estado, monto_reportado, monto_confirmado into v_pago from public.pago_reserva
    where reserva_id = p_reserva_id and metodo = 'TRANSFERENCIA_DIRECTA'
    order by (estado <> 'RECHAZADO') desc, created_at desc limit 1;
  if not found then return least(coalesce(v_sena, 0), v_total); end if;
  -- REPORTADO (nadie ha comprobado el dinero) y RECHAZADO no cuentan como recibidos.
  if v_pago.estado <> 'VERIFICADO' then return 0; end if;
  return least(coalesce(v_pago.monto_confirmado, v_pago.monto_reportado), v_total);
end $$;
