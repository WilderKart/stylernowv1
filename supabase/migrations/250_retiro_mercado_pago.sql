-- StylerNow — Migración 250: retiro definitivo de Mercado Pago.
--
-- Decisión (2026-12-18): el cobro en línea del cliente a la barbería es SOLO Wompi (llaves de cada barbería, 248/249) o pago directo;
-- lo que las barberías pagan a TAWILSTACK va SOLO por Bold. El código de Mercado Pago ya se eliminó (se despliega ANTES que esta migración).
--
-- Qué hace:
--   1. Los triggers de `pago` dejan de tener la rama de Mercado Pago y se bloquea insertar cobros nuevos con esa pasarela.
--   2. Se quita la lógica de conexión OAuth (tablas, RPC, columna pago.conexion_pago_id).
--   3. Crea `reembolso_marcar_manual` (solo servicio): el reembolso de un cobro de Wompi lo hace la barbería, así que la solicitud
--      queda en REQUIERE_REVISION con su evento de auditoría (antes la enviaba el worker de Mercado Pago).
-- Se CONSERVAN los `pago` históricos con pasarela='MERCADOPAGO' y `_libro_proveedor`/`_pago_proveedor` (el libro histórico los lee).

-- ═══ 1. Triggers de pago ═══
create or replace function public.trg_pago_cuenta_cobro()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_benef text;
begin
  v_benef := public.beneficiario_pago(new.tipo);
  if coalesce(new.pasarela, '') = 'WOMPI' then
    if v_benef is distinct from 'NEGOCIO' then raise exception 'WOMPI_SOLO_COBROS_DE_BARBERIA'; end if;
    -- Solo al crear el cobro: después, confirmar o rechazar un pago ya iniciado no depende de que la cuenta siga activa.
    if tg_op = 'INSERT' and not public.negocio_cobra_con_wompi(new.negocio_id) then raise exception 'NEGOCIO_SIN_CUENTA_PAGO'; end if;
    new.cuenta_cobro := 'NEGOCIO';
    new.marketplace_fee := 0;   -- StylerNow no retiene nada: el 100 % va a la cuenta de la barbería
    return new;
  end if;
  new.cuenta_cobro := coalesce(new.cuenta_cobro, v_benef);
  return new;
end $$;

create or replace function public.trg_pago_cuenta_inmutable()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('postgres', 'supabase_admin') then return new; end if;
  if (old.cuenta_cobro is not null and new.cuenta_cobro is distinct from old.cuenta_cobro)
     or new.marketplace_fee is distinct from old.marketplace_fee then
    raise exception 'PAGO_CAMPO_INMUTABLE';
  end if;
  return new;
end $$;

-- Ya no se pueden crear cobros nuevos con Mercado Pago; Wompi solo para cobros de barbería; el dinero de TAWILSTACK solo por Bold.
create or replace function public.trg_bloquear_mercadopago()
returns trigger language plpgsql set search_path = public as $$
declare v text;
begin
  if tg_table_name = 'pago' then
    v := upper(replace(coalesce(new.pasarela, ''), '_', ''));
    if v = 'MERCADOPAGO' then raise exception 'MERCADOPAGO_RETIRADO'; end if;
    if v = 'WOMPI' and public.beneficiario_pago(new.tipo) is distinct from 'NEGOCIO' then
      raise exception 'WOMPI_SOLO_COBROS_DE_BARBERIA';
    end if;
  end if;
  return new;
end $$;

create or replace function public._pago_es_ingreso_stylernow(p public.pago)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(
    p.tipo::text in ('SUSCRIPCION', 'PAQUETE_CREDITOS_IA', 'PAQUETE_CONVERSACIONES_WHATSAPP')
    and p.reserva_id is null
    and p.cuenta_cobro = 'PLATAFORMA'
    and p.negocio_id is not null, false)
$$;

-- ═══ 2. Reembolsos de Wompi: los gestiona la barbería (manual) ═══
create or replace function public.reembolso_marcar_manual(p_reembolso_id uuid, p_motivo text default 'DEVOLUCION_MANUAL')
returns void language plpgsql security definer set search_path = public as $$
declare r public.reembolso;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  select * into r from public.reembolso where id = p_reembolso_id for update;
  if not found then raise exception 'REEMBOLSO_NO_ENCONTRADO'; end if;
  if r.estado not in ('SOLICITADO', 'PROCESANDO') then return; end if;   -- idempotente
  update public.reembolso set estado = 'REQUIERE_REVISION', ultimo_error = coalesce(p_motivo, 'DEVOLUCION_MANUAL') where id = r.id;
  insert into public.reembolso_evento (reembolso_id, estado_origen, estado_destino, actor_tipo, detalle)
  values (r.id, r.estado, 'REQUIERE_REVISION', 'SISTEMA', jsonb_build_object('motivo', coalesce(p_motivo, 'DEVOLUCION_MANUAL')));
end $$;
revoke all on function public.reembolso_marcar_manual(uuid, text) from public, anon, authenticated;
grant execute on function public.reembolso_marcar_manual(uuid, text) to service_role;

-- ═══ 3. Fuera la conexión OAuth de Mercado Pago ═══
drop function if exists public.negocio_cobra_con_mercadopago(uuid);
drop function if exists public.conexion_pago_estado(uuid);
drop function if exists public.oauth_iniciar(uuid, uuid, text, text);
drop function if exists public.oauth_consumir(text, uuid);
drop function if exists public.conexion_guardar(uuid, uuid, text, text, text, text, timestamptz, text);
drop function if exists public.conexion_renovar_tokens(uuid, text, text, timestamptz);
drop function if exists public.conexion_marcar_estado(uuid, text, text);
drop function if exists public.conexion_desconectar(uuid, text);
drop function if exists public._conexion_evento(uuid, uuid, text, text, text, uuid, jsonb);

alter table public.pago drop column if exists conexion_pago_id;
drop table if exists public.conexion_pago_evento;
drop table if exists public.conexion_pago_negocio;
drop table if exists public.oauth_estado;
