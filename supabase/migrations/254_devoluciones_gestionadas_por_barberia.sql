-- 254 · Devoluciones gestionadas por la barbería
--
-- El dinero de un cobro de Wompi está en la cuenta de la BARBERÍA; StylerNow no lo mueve. Por eso la devolución la hace la barbería
-- desde su panel de Wompi (o por transferencia) y confirma aquí que ya la hizo. Hasta ahora la cola solo la veía el Super Admin.
--
--  1. reembolsos_negocio()          → lista las devoluciones del negocio del usuario (solo el propietario), con datos del cliente.
--  2. reembolso_confirmar_negocio() → el propietario marca «ya devolví»; pasa por las transiciones válidas hasta REEMBOLSADO,
--                                      actualiza el pago y notifica al cliente (misma ruta que `reembolso_registrar_resultado`).
--  3. Aviso a la barbería cuando se crea una devolución pendiente.
-- La solicitud ya no se mueve sola a REQUIERE_REVISION por el cron: «pendiente» es todo estado distinto de REEMBOLSADO.

create or replace function public.reembolsos_negocio(p_estado text default 'PENDIENTES')
returns table (
  id uuid, reserva_id uuid, monto numeric, pct numeric, motivo text, origen text, estado text, created_at timestamptz,
  confirmado_at timestamptz, cliente_nombre text, cliente_telefono text, hora_inicio timestamptz,
  pago_monto numeric, pago_pasarela text, id_transaccion text, referencia text
)
language plpgsql stable security definer set search_path = public as $$
declare v_neg uuid;
begin
  select n.id into v_neg from public.negocio n where n.owner_user_id = auth.uid() limit 1;
  if v_neg is null then raise exception 'NO_AUTORIZADO'; end if;
  return query
    select r.id, r.reserva_id, r.monto, r.pct, r.motivo, r.origen, r.estado, r.created_at, r.confirmado_at,
           p.nombre, p.telefono, rs.hora_inicio, pg.monto, pg.pasarela::text, pg.id_transaccion_pasarela,
           (select e.detalle->>'referencia' from public.reembolso_evento e
             where e.reembolso_id = r.id and e.actor_tipo = 'NEGOCIO' and e.estado_destino = 'REEMBOLSADO'
             order by e.id desc limit 1)
      from public.reembolso r
      left join public.perfil p on p.id = r.cliente_id
      left join public.reserva rs on rs.id = r.reserva_id
      left join public.pago pg on pg.id = r.pago_id
     where r.negocio_id = v_neg
       and case when p_estado = 'HECHAS' then r.estado = 'REEMBOLSADO' else r.estado <> 'REEMBOLSADO' end
     order by r.created_at desc
     limit 200;
end $$;
revoke all on function public.reembolsos_negocio(text) from public, anon, authenticated;
grant execute on function public.reembolsos_negocio(text) to authenticated;

create or replace function public.reembolso_confirmar_negocio(p_reembolso_id uuid, p_referencia text default null)
returns text language plpgsql security definer set search_path = public as $$
declare r public.reembolso; v_ref text := nullif(left(btrim(coalesce(p_referencia, '')), 80), '');
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reembolso where id = p_reembolso_id for update;
  if not found then raise exception 'REEMBOLSO_NO_ENCONTRADO'; end if;
  if not coalesce(public.is_barberia_de(r.negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if r.estado = 'REEMBOLSADO' then return 'REEMBOLSADO'; end if;   -- idempotente

  if r.estado in ('ELEGIBLE', 'FALLIDO', 'REQUIERE_REVISION') then
    update public.reembolso set estado = 'SOLICITADO', solicitado_at = coalesce(solicitado_at, now()) where id = r.id;
    insert into public.reembolso_evento (reembolso_id, estado_origen, estado_destino, actor_tipo, actor_id, detalle)
    values (r.id, r.estado, 'SOLICITADO', 'NEGOCIO', auth.uid(), jsonb_build_object('motivo', 'DEVOLUCION_MANUAL_NEGOCIO'));
  end if;

  insert into public.reembolso_evento (reembolso_id, estado_origen, estado_destino, actor_tipo, actor_id, detalle)
  values (r.id, 'SOLICITADO', 'REEMBOLSADO', 'NEGOCIO', auth.uid(), jsonb_build_object('referencia', v_ref, 'monto', r.monto));

  return public.reembolso_registrar_resultado(r.id, 'approved', v_ref, null);
end $$;
revoke all on function public.reembolso_confirmar_negocio(uuid, text) from public, anon, authenticated;
grant execute on function public.reembolso_confirmar_negocio(uuid, text) to authenticated;

-- Aviso al propietario (correo + push con sonido y vibración + panel) cuando nace una devolución que debe hacer él.
insert into public.notificacion_evento (codigo, categoria, audiencia, esencial, descripcion_es, descripcion_en) values
  ('NEGOCIO_DEVOLUCION_PENDIENTE', 'TRANSACCIONAL', 'NEGOCIO', true, 'Devolución pendiente a un cliente', 'Pending refund to a client')
on conflict (codigo) do nothing;

with base (codigo, idioma, asunto, texto, html) as (values
  ('NEGOCIO_DEVOLUCION_PENDIENTE', 'es', 'Debes devolver {{monto}} a {{cliente}}',
   '{{cliente}} canceló: devuelve {{monto}} desde tu cuenta de Wompi y confírmalo en Devoluciones.',
   '<p><strong>{{cliente}}</strong> canceló su cita del {{fecha}} en {{negocio}} y le corresponde una devolución de <strong>{{monto}}</strong>.</p><p>El dinero está en tu cuenta de Wompi: devuélvelo desde allí (o por transferencia) y marca «Ya devolví» en la sección Devoluciones de tu panel.</p>'),
  ('NEGOCIO_DEVOLUCION_PENDIENTE', 'en', 'You must refund {{monto}} to {{cliente}}',
   '{{cliente}} cancelled: refund {{monto}} from your Wompi account and confirm it in Refunds.',
   '<p><strong>{{cliente}}</strong> cancelled the appointment on {{fecha}} at {{negocio}} and is owed a refund of <strong>{{monto}}</strong>.</p><p>The money is in your Wompi account: refund it there (or by transfer) and mark "Already refunded" in the Refunds section of your panel.</p>')
), filas as (
  select codigo, 'EMAIL'::text as canal, idioma, asunto, html as cuerpo from base
  union all select codigo, 'PUSH', idioma, asunto, texto from base
  union all select codigo, 'PANEL', idioma, asunto, texto from base
)
insert into public.notificacion_plantilla (codigo, canal, idioma, negocio_id, asunto, cuerpo, version, activa)
select f.codigo, f.canal, f.idioma, null, f.asunto, f.cuerpo, 1, true from filas f
where not exists (select 1 from public.notificacion_plantilla t
                  where t.codigo = f.codigo and t.canal = f.canal and t.idioma = f.idioma and t.negocio_id is null);

create or replace function public.trg_notif_reembolso_negocio()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_datos jsonb;
begin
  begin
    select owner_user_id into v_owner from public.negocio where id = new.negocio_id;
    if v_owner is not null then
      v_datos := jsonb_build_object(
        'negocio', coalesce((select n.nombre from public.negocio n where n.id = new.negocio_id), 'StylerNow'),
        'cliente', coalesce((select p.nombre from public.perfil p where p.id = new.cliente_id), 'Un cliente'),
        'fecha', coalesce((select to_char(r.hora_inicio at time zone 'America/Bogota', 'DD/MM/YYYY HH24:MI') from public.reserva r where r.id = new.reserva_id), ''),
        'monto', public._notif_monto(new.monto, new.negocio_id),
        'ruta', '/panel/devoluciones');
      perform public._notif_encolar_canales('NEGOCIO_DEVOLUCION_PENDIENTE', v_owner, new.negocio_id, v_datos,
        'reembolso_neg:' || new.id::text, array['EMAIL', 'PUSH', 'PANEL']);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function public.trg_notif_reembolso_negocio() from public, anon, authenticated;

drop trigger if exists trg_notif_reembolso_negocio on public.reembolso;
create trigger trg_notif_reembolso_negocio after insert on public.reembolso
  for each row execute function public.trg_notif_reembolso_negocio();

-- Al aprobarse el reembolso por la barbería ya se avisa al cliente (reembolso_registrar_resultado + trg_notif_reembolso: correo y push).
-- El aviso inicial «Estamos procesando tu reembolso» pasa a decir quién lo devuelve.
update public.notificacion_plantilla set
  asunto = case canal when 'EMAIL' then 'Tu reembolso fue registrado' when 'PUSH' then 'Tu reembolso fue registrado' else asunto end,
  cuerpo = case canal
    when 'EMAIL' then '<p>Registramos tu reembolso de <strong>{{monto}}</strong> en {{negocio}}. La barbería lo devuelve directamente a tu medio de pago y te avisaremos cuando lo confirme.</p>'
    when 'PUSH' then 'Registramos tu reembolso de {{monto}}. {{negocio}} lo devolverá a tu medio de pago.'
    else cuerpo end
 where codigo = 'REEMBOLSO_SOLICITADO' and idioma = 'es' and negocio_id is null and canal in ('EMAIL', 'PUSH');
update public.notificacion_plantilla set
  cuerpo = case canal
    when 'EMAIL' then '<p>{{negocio}} confirmó el reembolso de <strong>{{monto}}</strong>. Puede tardar unos días en verse en tu medio de pago.</p>'
    when 'PUSH' then '{{negocio}} te devolvió {{monto}}. Puede tardar unos días en verse en tu medio de pago.'
    else cuerpo end
 where codigo = 'REEMBOLSO_CONFIRMADO' and idioma = 'es' and negocio_id is null and canal in ('EMAIL', 'PUSH');
