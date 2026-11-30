-- 212 — Recordatorios de cita puntuales (H-07).
--
-- Antes: `notif_generar_programadas` solo corría una vez al día (cron de Vercel, plan Hobby: no permite más frecuencia),
-- así que una cita agendada después de esa hora nunca recibía recordatorio y los avisos salían a las 03:00 (hora Bogotá).
-- Ahora: pg_cron (incluido en Supabase, sin costo extra) ejecuta el generador cada 10 minutos DESDE la base. El generador
-- solo encola en el outbox; el trigger de la 198 despacha al instante por pg_net. La clave de idempotencia
-- (reserva + hora de inicio) evita duplicados; si la cita se reprograma, la hora cambia y se genera un aviso nuevo.
--
-- Cambios en el generador:
--  · Ya no avisa de citas recién creadas (menos de 60 min): el cliente acaba de agendarlas y recibe la confirmación.
--  · Solo CONFIRMADA y futura (las canceladas, completadas o no_show no se avisan).
-- Zero Trust: sin cambios de permisos; la función sigue siendo solo service_role y el job corre como el dueño de la base.

create extension if not exists pg_cron;

create or replace function public.notif_generar_programadas(p_ventana_horas integer default 24)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_res public.reserva; v_rec integer := 0; v_pru integer := 0; v_tipo text;
begin
  for v_res in
    select re.* from public.reserva re
    where re.estado = 'CONFIRMADA' and re.hora_inicio > now()
      and re.hora_inicio <= now() + make_interval(hours => least(greatest(coalesce(p_ventana_horas, 24), 1), 72))
      and re.created_at <= now() - interval '60 minutes'
  loop
    v_rec := v_rec + public._notif_encolar_canales('RESERVA_RECORDATORIO', v_res.cliente_id, v_res.negocio_id,
      public._notif_datos_reserva(v_res, false),
      'reserva:' || v_res.id::text || ':recordatorio:' || extract(epoch from v_res.hora_inicio)::bigint, array['EMAIL', 'PUSH']);
  end loop;

  for r in
    select s.id, s.negocio_id, s.prueba_fin, n.owner_user_id, n.nombre
    from public.suscripcion s join public.negocio n on n.id = s.negocio_id
    where s.estado = 'TRIAL' and not s.activacion_manual and s.prueba_fin > now() and s.prueba_fin <= now() + interval '3 days'
  loop
    v_tipo := case when r.prueba_fin <= now() + interval '1 day' then '1D' else '3D' end;
    v_pru := v_pru + public._notif_encolar_canales('SUSCRIPCION_PRUEBA_POR_TERMINAR', r.owner_user_id, r.negocio_id,
      jsonb_build_object('negocio', r.nombre, 'fecha', to_char(r.prueba_fin at time zone 'America/Bogota', 'DD/MM/YYYY'),
                         'ruta', '/panel/suscripcion'),
      'suscripcion:' || r.id::text || ':prueba:' || v_tipo || ':' || extract(epoch from r.prueba_fin)::bigint,
      array['PUSH', 'PANEL']);
  end loop;
  return jsonb_build_object('recordatorios', v_rec, 'avisos_prueba', v_pru);
end $$;
revoke all on function public.notif_generar_programadas(integer) from public, anon, authenticated;
grant execute on function public.notif_generar_programadas(integer) to service_role;

-- Programación idempotente (re-ejecutar no duplica el job).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'notif_recordatorios') then
    perform cron.unschedule('notif_recordatorios');
  end if;
  perform cron.schedule('notif_recordatorios', '*/10 * * * *', $job$select public.notif_generar_programadas(24)$job$);
end $$;
