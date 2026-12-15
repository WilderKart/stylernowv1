-- 230 · Temporizador autoritativo del pago directo y recordatorios push opcionales.
--
--   1. estado_pago_directo_cliente(reserva): UNA fuente de verdad para la pantalla de pago. Devuelve la fase, el vencimiento del
--      bloqueo (expira_at) y la hora del servidor (`ahora`); el navegador calcula el tiempo restante con ese reloj y no con el suyo.
--      No cambia ningún plazo: 10 minutos para pagar (los fija la reserva) y el plazo de verificación del negocio (60 min por defecto).
--   2. Recordatorios al CLIENTE solo por push y solo si activó los avisos: faltan ~5 min, falta ~1 min y, cuando el servidor ya
--      canceló la reserva por tiempo, aviso de que debe elegir otro horario. Se originan en la base (pg_cron cada minuto), no en el
--      navegador. Una sola vez por reserva y umbral (clave de idempotencia del outbox).
--
-- Idempotente. Reversión en 230_..._REVERSION.sql.txt.

-- ════════════════════════════════════════════════════════════════════════
-- 1. Estado del pago directo para el cliente de la reserva
-- ════════════════════════════════════════════════════════════════════════
create or replace function public.estado_pago_directo_cliente(p_reserva_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.reserva; p public.pago_reserva; v_fase text; v_slug text; v_nombre text;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reserva where id = p_reserva_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  select * into p from public.pago_reserva x
   where x.reserva_id = r.id and x.metodo = 'TRANSFERENCIA_DIRECTA'
   order by (x.estado <> 'RECHAZADO') desc, x.created_at desc limit 1;
  select n.slug, n.nombre into v_slug, v_nombre from public.negocio n where n.id = r.negocio_id;

  v_fase := case
    when p.estado = 'VERIFICADO' or r.estado in ('CONFIRMADA', 'EN_CURSO', 'COMPLETADA') then 'CONFIRMADA'
    when p.estado = 'REPORTADO' and r.estado = 'PENDIENTE_PAGO' then 'VERIFICACION'
    when p.estado = 'RECHAZADO' then 'RECHAZADO'
    when r.estado = 'PENDIENTE_PAGO' and r.expira_at is not null and r.expira_at > now() then 'PAGO'
    -- El tiempo pasó pero el servidor aún no libera el turno (la expiración corre cada 5 minutos): la pantalla lo dice sin prometer.
    when r.estado = 'PENDIENTE_PAGO' then 'TIEMPO_AGOTADO'
    when r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_EXPIRADO' then 'VENCIDA'
    when r.estado = 'CANCELADA' and r.cancelado_motivo = 'VERIFICACION_VENCIDA' then 'VERIFICACION_VENCIDA'
    when r.estado = 'CANCELADA' then 'CANCELADA'
    else 'OTRO' end;

  return jsonb_build_object(
    'fase', v_fase,
    'ahora', now(),                                   -- reloj del servidor: el cliente corrige su desfase con este valor
    'expira_at', r.expira_at,                         -- fase PAGO: vence el pago · fase VERIFICACION: vence la verificación del negocio
    'comprobante_at', p.created_at,
    'horario_liberado', r.estado = 'CANCELADA',       -- solo es verdad cuando el servidor ya canceló la reserva
    'negocio_slug', v_slug, 'negocio_nombre', v_nombre);
end $$;
revoke all on function public.estado_pago_directo_cliente(uuid) from public, anon;
grant execute on function public.estado_pago_directo_cliente(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 2. Recordatorios push al cliente (opcionales: requieren que el cliente haya activado los avisos)
-- ════════════════════════════════════════════════════════════════════════
insert into public.notificacion_evento (codigo, categoria, audiencia, esencial, descripcion_es, descripcion_en) values
  ('CLIENTE_PAGO_DIRECTO_POR_VENCER', 'TRANSACCIONAL', 'CLIENTE', false, 'Te quedan pocos minutos para pagar tu cita', 'You have a few minutes left to pay for your booking'),
  ('CLIENTE_PAGO_DIRECTO_VENCIDO', 'TRANSACCIONAL', 'CLIENTE', false, 'El tiempo para pagar terminó', 'The time to pay has ended')
on conflict (codigo) do nothing;

insert into public.notificacion_plantilla (codigo, canal, idioma, negocio_id, asunto, cuerpo, version, activa)
select b.codigo, 'PUSH', b.idioma, null, b.asunto, b.cuerpo, 1, true
from (values
  ('CLIENTE_PAGO_DIRECTO_POR_VENCER', 'es', 'Quedan {{minutos}} min para pagar', 'Tu turno en {{negocio}} se libera si no envías el comprobante a tiempo.'),
  ('CLIENTE_PAGO_DIRECTO_POR_VENCER', 'en', '{{minutos}} min left to pay', 'Your slot at {{negocio}} is released if you do not send the receipt in time.'),
  ('CLIENTE_PAGO_DIRECTO_VENCIDO', 'es', 'Se terminó el tiempo para pagar', 'Tu turno en {{negocio}} se liberó. Si ya transferiste, contacta a la barbería; si no, elige un horario de nuevo.'),
  ('CLIENTE_PAGO_DIRECTO_VENCIDO', 'en', 'Payment time is over', 'Your slot at {{negocio}} was released. If you already transferred, contact the shop; otherwise pick a time again.')
) as b(codigo, idioma, asunto, cuerpo)
where not exists (select 1 from public.notificacion_plantilla t
                   where t.codigo = b.codigo and t.canal = 'PUSH' and t.idioma = b.idioma and t.negocio_id is null and t.activa);

create or replace function public.notif_pago_directo_cliente_por_vencer()
returns integer language plpgsql security definer set search_path = public as $$
declare x record; n integer := 0; v_umbral text;
begin
  -- Reservas esperando el pago (sin comprobante) a las que les falta ≤ 5 min: aviso de «5» (más de 1 min) o de «1» (último minuto).
  for x in
    select r as reserva, extract(epoch from (r.expira_at - now())) as seg
      from public.reserva r
     where r.estado = 'PENDIENTE_PAGO'
       and r.expira_at > now() and r.expira_at - now() <= interval '5 minutes'
       and not exists (select 1 from public.pago_reserva p where p.reserva_id = r.id and p.estado in ('REPORTADO', 'VERIFICADO'))
       and exists (select 1 from public.negocio_medio_pago m where m.negocio_id = r.negocio_id and m.activo)
     limit 500
  loop
    begin
      v_umbral := case when x.seg <= 60 then '1' else '5' end;
      if public._notif_encolar_canales('CLIENTE_PAGO_DIRECTO_POR_VENCER', (x.reserva).cliente_id, (x.reserva).negocio_id,
           public._notif_datos_reserva(x.reserva, false) || jsonb_build_object('minutos', v_umbral, 'ruta', '/reserva/' || (x.reserva).id::text || '/pago'),
           'pagodirecto_cli:' || (x.reserva).id::text || ':' || v_umbral, array['PUSH']) > 0 then
        n := n + 1;
      end if;
    exception when others then null;
    end;
  end loop;
  -- Vencimiento CONFIRMADO por el servidor (la reserva ya está cancelada por no pagar a tiempo), en los últimos 10 minutos.
  for x in
    select r as reserva from public.reserva r
     where r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_EXPIRADO'
       and r.updated_at > now() - interval '10 minutes'
       and exists (select 1 from public.negocio_medio_pago m where m.negocio_id = r.negocio_id and m.activo)
     limit 500
  loop
    begin
      if public._notif_encolar_canales('CLIENTE_PAGO_DIRECTO_VENCIDO', (x.reserva).cliente_id, (x.reserva).negocio_id,
           public._notif_datos_reserva(x.reserva, false) || jsonb_build_object('ruta', '/reserva/' || (x.reserva).id::text || '/pago'),
           'pagodirecto_cli:' || (x.reserva).id::text || ':vencido', array['PUSH']) > 0 then
        n := n + 1;
      end if;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke all on function public.notif_pago_directo_cliente_por_vencer() from public, anon, authenticated;
grant execute on function public.notif_pago_directo_cliente_por_vencer() to service_role;

-- Cada minuto: un recordatorio a ~5 min y otro a ~1 min exigen resolución de un minuto.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pago_directo_cliente_por_vencer') then
      perform cron.unschedule('pago_directo_cliente_por_vencer');
    end if;
    perform cron.schedule('pago_directo_cliente_por_vencer', '* * * * *', 'select public.notif_pago_directo_cliente_por_vencer()');
  end if;
end $$;
