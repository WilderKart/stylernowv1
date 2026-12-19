-- StylerNow — Migración 248: Wompi es el ÚNICO canal en línea de los cobros del cliente final a la barbería.
--
-- Reglas (aclaración de arquitectura 2026-12-18):
--   · Barbería → TAWILSTACK (suscripciones, adicionales, facturación electrónica…): solo Bold. No se toca.
--   · Cliente → barbería: Wompi (llaves de cada barbería, migración 247) o pago directo con comprobante (194/229). No se toca el pago directo.
--   · Mercado Pago deja de crear cobros nuevos. Los `pago` antiguos de Mercado Pago siguen pudiendo confirmarse (webhook/reconciliación)
--     hasta que Wompi quede validado y se retire el código; por eso aquí NO se bloquea el INSERT en el trigger (solo los puntos de creación).
--
-- Cubre: anticipo (crear_pago_sena), gift card (crear_gift_card) y membresía del cliente (suscribirse_membresia).
-- Saldo y propina en línea comparten el mismo mecanismo (beneficiario NEGOCIO, trigger de 247); hoy no existe una pantalla de pago en línea de saldo.

-- ═══ 1. Un negocio sin Wompi activo ya no ofrece pago en línea con pasarela ═══
create or replace function public.negocio_proveedor_en_linea(p_negocio_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when public.negocio_cobra_con_wompi(p_negocio_id) then 'WOMPI' end;
$$;

create or replace function public.negocio_cobra_en_linea(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.negocio_acepta_anticipo(p_negocio_id) or public.negocio_cobra_con_wompi(p_negocio_id);
$$;

-- ═══ 2. Anticipo: Wompi o nada (el cliente sin Wompi usa el pago directo, que no pasa por esta función) ═══
create or replace function public.crear_pago_sena(p_reserva_id uuid)
returns public.pago language plpgsql security definer set search_path = public as $$
declare
  v_cliente uuid := auth.uid();
  v_reserva public.reserva;
  v_pago public.pago;
begin
  perform public._exigir_operativo_reserva(p_reserva_id);
  perform pg_advisory_xact_lock(hashtextextended('sena:' || p_reserva_id::text, 0));
  if v_cliente is null then raise exception 'NO_AUTENTICADO'; end if;

  select * into v_reserva from public.reserva where id = p_reserva_id and cliente_id = v_cliente;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;

  if exists (select 1 from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'APROBADO') then
    raise exception 'PAGO_YA_PROCESADO';
  end if;
  if v_reserva.estado <> 'PENDIENTE_PAGO' then raise exception 'RESERVA_NO_PAGABLE'; end if;

  select * into v_pago from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'PENDIENTE' order by created_at desc limit 1;
  if found then return v_pago; end if;

  if not public.negocio_cobra_con_wompi(v_reserva.negocio_id) then raise exception 'NEGOCIO_SIN_PAGO_EN_LINEA'; end if;

  insert into public.pago (reserva_id, negocio_id, tipo, monto, estado, pasarela)
  values (p_reserva_id, v_reserva.negocio_id, 'SENA', v_reserva.monto_sena, 'PENDIENTE', 'WOMPI')
  returning * into v_pago;
  return v_pago;
end $$;

-- ═══ 3. Gift card (misma firma que 073/074) ═══
create or replace function public.crear_gift_card(
  p_negocio_id uuid, p_monto numeric, p_pin text,
  p_destinatario_email text default null, p_destinatario_telefono text default null, p_dias_vigencia int default 365,
  p_destinatario_nombre text default null, p_mensaje text default null
)
returns public.pago
language plpgsql security definer set search_path = public as $fn$
declare
  v_gift_card public.gift_card;
  v_pago public.pago;
  v_codigo text;
begin
  if p_monto <= 0 then raise exception 'MONTO_INVALIDO'; end if;
  if p_pin is null or length(p_pin) < 4 then raise exception 'PIN_INVALIDO'; end if;
  if not exists (select 1 from public.negocio where id = p_negocio_id and estado = 'ACTIVO') then
    raise exception 'NEGOCIO_NO_DISPONIBLE';
  end if;
  -- Antes de crear nada: una barbería sin Wompi activo no vende gift cards en línea.
  if not public.negocio_cobra_con_wompi(p_negocio_id) then raise exception 'NEGOCIO_SIN_PAGO_EN_LINEA'; end if;

  v_codigo := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 10));

  insert into public.gift_card (codigo, pin_hash, negocio_id, comprador_id, destinatario_email, destinatario_telefono, destinatario_nombre, mensaje, monto_original, saldo_actual, estado, fecha_expiracion)
  values (v_codigo, extensions.crypt(p_pin, extensions.gen_salt('bf')), p_negocio_id, auth.uid(), p_destinatario_email, p_destinatario_telefono, p_destinatario_nombre, p_mensaje, p_monto, p_monto, 'BLOQUEADA', now() + make_interval(days => p_dias_vigencia))
  returning * into v_gift_card;

  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata)
  values (p_negocio_id, 'GIFT_CARD', p_monto, 'PENDIENTE', 'WOMPI', jsonb_build_object('gift_card_id', v_gift_card.id))
  returning * into v_pago;

  return v_pago;
end;
$fn$;
grant execute on function public.crear_gift_card(uuid, numeric, text, text, text, int, text, text) to authenticated;

-- ═══ 4. Membresía del cliente (misma firma que 054) ═══
create or replace function public.suscribirse_membresia(p_plan_id uuid)
returns public.pago
language plpgsql security definer set search_path = public as $fn$
declare
  v_plan public.membresia_plan;
  v_pago public.pago;
begin
  select * into v_plan from public.membresia_plan where id = p_plan_id and activo = true;
  if not found then raise exception 'PLAN_NO_DISPONIBLE'; end if;

  if exists (
    select 1 from public.cliente_membresia
    where cliente_id = auth.uid() and negocio_id = v_plan.negocio_id and estado in ('ACTIVA', 'PROXIMA_A_VENCER', 'SUSPENDIDA')
  ) then
    raise exception 'YA_TIENE_MEMBRESIA_ACTIVA';
  end if;
  if not public.negocio_cobra_con_wompi(v_plan.negocio_id) then raise exception 'NEGOCIO_SIN_PAGO_EN_LINEA'; end if;

  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata)
  values (v_plan.negocio_id, 'MEMBRESIA', v_plan.precio, 'PENDIENTE', 'WOMPI', jsonb_build_object('plan_id', p_plan_id, 'cliente_id', auth.uid()))
  returning * into v_pago;

  return v_pago;
end;
$fn$;
grant execute on function public.suscribirse_membresia(uuid) to authenticated;
