-- 223 · Pago directo: la cita queda PENDIENTE de verificación y solo se confirma cuando el negocio valida el comprobante.
--
-- Punto 5 del programa de cierre (2026-12-08). Sin aplicar en producción.
--
-- Antes (194/205): al subir el comprobante la reserva pasaba a CONFIRMADA en el acto, aunque nadie hubiera visto el dinero.
-- Ahora:
--   · registrar_pago_directo_reserva deja la reserva en PENDIENTE_PAGO (el turno sigue apartado por la restricción de
--     solapamiento) y fija el vencimiento en ahora + plazo del negocio, sin pasar de la hora de la cita.
--   · verificar_pago_reserva (dueño) marca el pago VERIFICADO y CONFIRMA la reserva.
--   · anular_cita_por_pago_invalido también rechaza un comprobante que aún no se ha confirmado.
--   · expirar_reservas_vencidas cancela con motivo VERIFICACION_VENCIDA si había comprobante sin verificar (así no se ofrece
--     "recuperar" el turno, que es solo para bloqueos de 10 minutos sin comprobante), y PAGO_EXPIRADO en lo demás.
--   · El vencimiento corre cada 5 minutos con pg_cron (antes solo en el cron diario: un bloqueo vencido podía ocupar el
--     horario hasta 24 horas).
--   · Plazo configurable por negocio: negocio_medio_pago_directo.plazo_verificacion_min (15 min a 24 h, 120 por defecto).
--
-- Las funciones con parches de migraciones anteriores (194→205→210) se modifican por ancla, igual que en 205: si el texto
-- esperado no está, la migración falla en lugar de dejar una función a medias. Idempotente.

-- 1. Plazo configurable
alter table public.negocio_medio_pago_directo
  add column if not exists plazo_verificacion_min integer not null default 120;
alter table public.negocio_medio_pago_directo drop constraint if exists negocio_medio_pago_directo_plazo_verificacion_check;
alter table public.negocio_medio_pago_directo add constraint negocio_medio_pago_directo_plazo_verificacion_check
  check (plazo_verificacion_min between 15 and 1440);
comment on column public.negocio_medio_pago_directo.plazo_verificacion_min is
  'Minutos que tiene el negocio para verificar un comprobante antes de que la cita se cancele (nunca después de la hora de la cita).';

-- 2. registrar_pago_directo_reserva: ya no confirma; extiende el bloqueo hasta el plazo de verificación
do $$
declare
  v_def text;
  v_viejo constant text := E'    update public.reserva set estado = ''CONFIRMADA'', expira_at = null, updated_at = now() where id = r.id;';
  v_nuevo constant text := E'    -- 223: la cita queda pendiente de verificación; el turno sigue apartado hasta el plazo del negocio.\n'
    || E'    update public.reserva set expira_at = least(now() + make_interval(mins => coalesce(m.plazo_verificacion_min, 120)), r.hora_inicio), updated_at = now() where id = r.id;';
begin
  v_def := replace(pg_get_functiondef('public.registrar_pago_directo_reserva(uuid,numeric,text,text)'::regprocedure), E'\r', '');
  if position('-- 223:' in v_def) > 0 then return; end if;
  if position(v_viejo in v_def) = 0 then raise exception 'ANCLA_NO_ENCONTRADA registrar_pago_directo_reserva'; end if;
  execute replace(v_def, v_viejo, v_nuevo);
end $$;

-- 2b. _reserva_recuperar_interno (205): al reubicar una reserva con comprobante, solo confirma si el pago ya fue VERIFICADO;
--     con un comprobante solo REPORTADO queda pendiente de verificación con el plazo del negocio.
do $$
declare
  v_def text;
  v_viejo1 constant text := E'  v_estado := case when v_pago then ''CONFIRMADA''::public.reserva_estado else ''PENDIENTE_PAGO''::public.reserva_estado end;';
  v_nuevo1 constant text := E'  -- 223: solo un pago VERIFICADO confirma; uno REPORTADO deja la cita pendiente de verificación.\n'
    || E'  v_estado := case when exists (select 1 from public.pago_reserva pr where pr.reserva_id = r.id and pr.metodo = ''TRANSFERENCIA_DIRECTA'' and pr.estado = ''VERIFICADO'')\n'
    || E'                   then ''CONFIRMADA''::public.reserva_estado else ''PENDIENTE_PAGO''::public.reserva_estado end;';
  v_viejo2 constant text := E'           expira_at = case when v_pago then null else now() + interval ''10 minutes'' end, updated_at = now()';
  v_nuevo2 constant text := E'           expira_at = case when v_estado = ''CONFIRMADA'' then null\n'
    || E'                            when v_pago then least(now() + make_interval(mins => coalesce((select m.plazo_verificacion_min from public.negocio_medio_pago_directo m where m.negocio_id = r.negocio_id), 120)), v_hora)\n'
    || E'                            else now() + interval ''10 minutes'' end, updated_at = now()';
begin
  v_def := replace(pg_get_functiondef('public._reserva_recuperar_interno(uuid,timestamptz,uuid)'::regprocedure), E'\r', '');
  if position('-- 223:' in v_def) > 0 then return; end if;
  if position(v_viejo1 in v_def) = 0 or position(v_viejo2 in v_def) = 0 then raise exception 'ANCLA_NO_ENCONTRADA _reserva_recuperar_interno'; end if;
  execute replace(replace(v_def, v_viejo1, v_nuevo1), v_viejo2, v_nuevo2);
end $$;

-- 3. anular_cita_por_pago_invalido: también antes de confirmar
do $$
declare
  v_def text;
  v_viejo constant text := E'  if r.estado <> ''CONFIRMADA'' then raise exception ''RESERVA_NO_ANULABLE''; end if;';
  v_nuevo constant text := E'  if r.estado not in (''CONFIRMADA'', ''PENDIENTE_PAGO'') then raise exception ''RESERVA_NO_ANULABLE''; end if; -- 223';
begin
  v_def := replace(pg_get_functiondef('public.anular_cita_por_pago_invalido(uuid,text)'::regprocedure), E'\r', '');
  if position('-- 223' in v_def) > 0 then return; end if;
  if position(v_viejo in v_def) = 0 then raise exception 'ANCLA_NO_ENCONTRADA anular_cita_por_pago_invalido'; end if;
  execute replace(v_def, v_viejo, v_nuevo);
end $$;

-- 4. verificar_pago_reserva: verificar confirma la cita
create or replace function public.verificar_pago_reserva(p_pago_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare p public.pago_reserva; r public.reserva;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into p from public.pago_reserva where id = p_pago_id for update;
  if not found then raise exception 'PAGO_NO_ENCONTRADO'; end if;
  if not public._es_dueno_o_supersu(p.negocio_id) then raise exception 'NO_AUTORIZADO'; end if;
  if p.estado = 'VERIFICADO' then return; end if;
  if p.estado <> 'REPORTADO' then raise exception 'PAGO_NO_VERIFICABLE'; end if;

  select * into r from public.reserva where id = p.reserva_id for update;
  update public.pago_reserva set estado = 'VERIFICADO', revisado_por = auth.uid(), revisado_at = now() where id = p.id;

  -- Solo se confirma una cita que sigue apartada. Si ya venció o se canceló, el pago queda registrado como recibido
  -- (el negocio debe devolverlo o acordar con el cliente) pero la cita no revive: el turno pudo tomarlo otra persona.
  if r.estado = 'PENDIENTE_PAGO' then
    begin
      update public.reserva set estado = 'CONFIRMADA', expira_at = null, updated_at = now() where id = r.id;
    exception when exclusion_violation then
      raise exception 'HORARIO_NO_DISPONIBLE';
    end;
    begin
      perform public._notificar(r.cliente_id, 'CITA_CONFIRMADA', 'Tu cita está confirmada',
        'El negocio verificó tu pago. Te esperamos.',
        'Your appointment is confirmed', 'The business verified your payment. See you soon.',
        r.id, r.negocio_id, 'pago_verificado:' || r.id::text);
    exception when others then
      null;
    end;
  end if;

  perform public._auditar_pago('pago_reserva', p.id, 'PAGO_DIRECTO_VERIFICADO', p.negocio_id, null,
    jsonb_build_object('estado', p.estado, 'reserva_estado', r.estado),
    jsonb_build_object('estado', 'VERIFICADO', 'reserva_id', p.reserva_id,
                       'reserva_estado', case when r.estado = 'PENDIENTE_PAGO' then 'CONFIRMADA' else r.estado::text end));
end $$;

-- 5. expirar_reservas_vencidas: motivo distinto cuando había comprobante sin verificar
create or replace function public.expirar_reservas_vencidas()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  with vencidas as (
    update public.reserva r
    set estado = 'CANCELADA',
        cancelado_por = 'PLATAFORMA',
        cancelado_motivo = case
          when exists (select 1 from public.pago_reserva pr
                        where pr.reserva_id = r.id and pr.metodo = 'TRANSFERENCIA_DIRECTA' and pr.estado = 'REPORTADO')
            then 'VERIFICACION_VENCIDA'
          else 'PAGO_EXPIRADO' end,
        updated_at = now()
    where r.estado = 'PENDIENTE_PAGO'
      and r.expira_at is not null
      and r.expira_at < now()
    returning r.id
  )
  select array_agg(id) into v_ids from vencidas;

  if v_ids is not null then
    update public.pago
    set estado = 'RECHAZADO', updated_at = now()
    where reserva_id = any(v_ids) and estado = 'PENDIENTE';
  end if;

  return coalesce(array_length(v_ids, 1), 0);
end;
$$;

revoke all on function public.verificar_pago_reserva(uuid) from public, anon;
grant execute on function public.verificar_pago_reserva(uuid) to authenticated;
revoke all on function public.expirar_reservas_vencidas() from public, anon, authenticated;
grant execute on function public.expirar_reservas_vencidas() to service_role;

-- 6. Vencimiento cada 5 minutos
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'reservas_vencer') then
      perform cron.unschedule('reservas_vencer');
    end if;
    perform cron.schedule('reservas_vencer', '*/5 * * * *', 'select public.expirar_reservas_vencidas()');
  end if;
end $$;
