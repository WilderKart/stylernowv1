-- 227 · Recordatorio al negocio para verificar un pago directo antes de que la cita se cancele.
--
-- Pedido del propietario (2026-12-08): con la 223 la cita queda pendiente hasta que el negocio verifica el comprobante y se
-- cancela sola al vencer el plazo (60 min por defecto). El negocio debe enterarse a tiempo por push y por correo.
--
--   1. El aviso inicial NEGOCIO_PAGO_DIRECTO_REPORTADO deja de decir «la cita ya está agendada»: ahora explica que la cita
--      queda pendiente hasta verificar y que se cancela sola si no se verifica a tiempo (plantillas versión 2).
--   2. Evento nuevo NEGOCIO_PAGO_DIRECTO_POR_VENCER (esencial: el correo no se puede apagar en preferencias).
--   3. notif_pago_directo_por_vencer(): cada 5 minutos busca comprobantes REPORTADO cuya cita sigue PENDIENTE_PAGO y a la que le
--      quedan 20 minutos o menos (o la mitad del plazo, si el plazo es más corto) y avisa al dueño por correo, push y panel.
--      Una sola vez por pago (clave de idempotencia del outbox).
--   4. Ambos eventos pasan a esenciales.
--
-- No cambia recordatorios de citas ni ningún otro aviso. Idempotente. Reversión en 227_..._REVERSION.sql.txt.

-- 1. Catálogo
insert into public.notificacion_evento (codigo, categoria, audiencia, esencial, descripcion_es, descripcion_en) values
  ('NEGOCIO_PAGO_DIRECTO_POR_VENCER', 'TRANSACCIONAL', 'NEGOCIO', true,
   'Un pago directo está por vencer sin verificar', 'A direct payment is about to expire unverified')
on conflict (codigo) do nothing;
update public.notificacion_evento set esencial = true
 where codigo in ('NEGOCIO_PAGO_DIRECTO_REPORTADO', 'NEGOCIO_PAGO_DIRECTO_POR_VENCER') and not esencial;

-- 2. Aviso inicial: versión 2 de las plantillas globales
do $$
begin
  if exists (select 1 from public.notificacion_plantilla
              where codigo = 'NEGOCIO_PAGO_DIRECTO_REPORTADO' and negocio_id is null and activa and version >= 2) then
    return;   -- ya migrada
  end if;
  update public.notificacion_plantilla set activa = false
   where codigo = 'NEGOCIO_PAGO_DIRECTO_REPORTADO' and negocio_id is null and activa;

  insert into public.notificacion_plantilla (codigo, canal, idioma, negocio_id, asunto, cuerpo, version, activa)
  select 'NEGOCIO_PAGO_DIRECTO_REPORTADO', b.canal, b.idioma, null, b.asunto, b.cuerpo, 2, true
  from (values
    ('EMAIL', 'es', 'Verifica el pago de {{cliente}}',
     '<p><strong>{{cliente}}</strong> reportó una transferencia de <strong>{{monto}}</strong> para su cita del {{fecha}} en {{negocio}}.</p><p>La cita queda <strong>pendiente hasta que verifiques</strong> que el dinero llegó a tu cuenta. Si no la verificas dentro del plazo, se cancela automáticamente y el horario se libera.</p><p>Revisa el comprobante en «Pagos directos».</p>'),
    ('EMAIL', 'en', 'Verify the payment from {{cliente}}',
     '<p><strong>{{cliente}}</strong> reported a transfer of <strong>{{monto}}</strong> for their appointment on {{fecha}} at {{negocio}}.</p><p>The booking stays <strong>pending until you verify</strong> the money reached your account. If you do not verify it in time, it is cancelled automatically and the slot is released.</p><p>Review the receipt in "Direct payments".</p>'),
    ('PUSH', 'es', 'Verifica el pago de {{cliente}}', '{{cliente}} reportó {{monto}}. La cita se confirma cuando verifiques el pago.'),
    ('PUSH', 'en', 'Verify the payment from {{cliente}}', '{{cliente}} reported {{monto}}. The booking is confirmed once you verify it.'),
    ('PANEL', 'es', 'Verifica el pago de {{cliente}}', '{{cliente}} reportó {{monto}} para el {{fecha}}. La cita está pendiente hasta que verifiques.'),
    ('PANEL', 'en', 'Verify the payment from {{cliente}}', '{{cliente}} reported {{monto}} for {{fecha}}. The booking is pending until you verify.')
  ) as b(canal, idioma, asunto, cuerpo);
end $$;

-- 3. Plantillas del recordatorio
insert into public.notificacion_plantilla (codigo, canal, idioma, negocio_id, asunto, cuerpo, version, activa)
select 'NEGOCIO_PAGO_DIRECTO_POR_VENCER', b.canal, b.idioma, null, b.asunto, b.cuerpo, 1, true
from (values
  ('EMAIL', 'es', 'Quedan {{minutos}} min: verifica el pago de {{cliente}}',
   '<p>La cita de <strong>{{cliente}}</strong> del {{fecha}} en {{negocio}} sigue <strong>pendiente de verificación</strong> ({{monto}}).</p><p>Si no verificas el pago antes de las <strong>{{vence}}</strong>, la cita se cancela automáticamente.</p><p>Entra a «Pagos directos» y confirma o rechaza el comprobante.</p>'),
  ('EMAIL', 'en', '{{minutos}} min left: verify the payment from {{cliente}}',
   '<p>The appointment of <strong>{{cliente}}</strong> on {{fecha}} at {{negocio}} is still <strong>pending verification</strong> ({{monto}}).</p><p>If you do not verify the payment before <strong>{{vence}}</strong>, the booking is cancelled automatically.</p><p>Go to "Direct payments" to confirm or reject the receipt.</p>'),
  ('PUSH', 'es', 'Quedan {{minutos}} min para verificar un pago', 'Verifica el pago de {{cliente}} antes de las {{vence}} o la cita se cancela.'),
  ('PUSH', 'en', '{{minutos}} min left to verify a payment', 'Verify the payment from {{cliente}} before {{vence}} or the booking is cancelled.'),
  ('PANEL', 'es', 'Pago por vencer de {{cliente}}', 'Verifica antes de las {{vence}} o la cita del {{fecha}} se cancela.'),
  ('PANEL', 'en', 'Payment about to expire from {{cliente}}', 'Verify before {{vence}} or the {{fecha}} booking is cancelled.')
) as b(canal, idioma, asunto, cuerpo)
where not exists (select 1 from public.notificacion_plantilla t
                   where t.codigo = 'NEGOCIO_PAGO_DIRECTO_POR_VENCER' and t.canal = b.canal and t.idioma = b.idioma
                     and t.negocio_id is null and t.activa);

-- 4. Generador del recordatorio
create or replace function public.notif_pago_directo_por_vencer()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  x record;
  v_tz text;
  v_owner uuid;
  v_min integer;
  n integer := 0;
begin
  for x in
    select p.id as pago_id, p.monto_reportado, r as reserva
      from public.pago_reserva p
      join public.reserva r on r.id = p.reserva_id
     where p.metodo = 'TRANSFERENCIA_DIRECTA'
       and p.estado = 'REPORTADO'
       and r.estado = 'PENDIENTE_PAGO'
       and r.expira_at is not null
       and r.expira_at > now()
       -- quedan 20 min o menos, o la mitad del plazo si el plazo total es más corto (p. ej. 15 min → aviso a los 7,5 min)
       and r.expira_at - now() <= least(interval '20 minutes', (r.expira_at - p.created_at) / 2)
     limit 500
  loop
    begin
      select n2.owner_user_id into v_owner from public.negocio n2 where n2.id = (x.reserva).negocio_id;
      select coalesce(s.zona_horaria, 'America/Bogota') into v_tz from public.sede s where s.id = (x.reserva).sede_id;
      if v_owner is null or exists (select 1 from public.notificacion_outbox o
                     where o.idempotency_key = 'pagodirecto_vence:' || x.pago_id::text || ':EMAIL:' || v_owner::text) then
        continue;   -- ya avisado
      end if;
      v_min := greatest(1, ceil(extract(epoch from ((x.reserva).expira_at - now())) / 60)::integer);
      if public._notif_encolar_canales('NEGOCIO_PAGO_DIRECTO_POR_VENCER', v_owner, (x.reserva).negocio_id,
           public._notif_datos_reserva(x.reserva, true)
             || jsonb_build_object(
                  'monto', public._notif_monto(x.monto_reportado, (x.reserva).negocio_id),
                  'vence', to_char((x.reserva).expira_at at time zone coalesce(v_tz, 'America/Bogota'), 'HH24:MI'),
                  'minutos', v_min::text,
                  'ruta', '/panel/pagos'),
           'pagodirecto_vence:' || x.pago_id::text, array['EMAIL', 'PUSH', 'PANEL']) > 0 then
        n := n + 1;
      end if;
    exception when others then
      null;   -- un aviso fallido no detiene los demás
    end;
  end loop;
  return n;
end $$;
revoke all on function public.notif_pago_directo_por_vencer() from public, anon, authenticated;
grant execute on function public.notif_pago_directo_por_vencer() to service_role;

-- 5. Cada 5 minutos (desfasado 2 min del vencimiento de la 223 para no coincidir)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pago_directo_por_vencer') then
      perform cron.unschedule('pago_directo_por_vencer');
    end if;
    perform cron.schedule('pago_directo_por_vencer', '2-59/5 * * * *', 'select public.notif_pago_directo_por_vencer()');
  end if;
end $$;
