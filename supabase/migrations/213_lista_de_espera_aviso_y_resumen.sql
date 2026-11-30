-- 213 — Lista de espera («fila virtual») de punta a punta (H-04). Reglas: StylerNow_Project_Bible_V3/03-Business-Rules/10_Waitlist_System.md
--
-- Antes: el cliente se anotaba y la app le prometía «te avisamos apenas se libere un cupo», pero NADA avisaba (sin trigger,
-- sin vencimientos, sin vista para el negocio). Ahora:
--  1. Al cancelarse una cita futura, se avisa SOLO a la primera entrada compatible de la cola (FIFO) → estado NOTIFICADA.
--  2. Ventana de 15 minutos: pasado ese tiempo pasa a EXPIRADA_VENTANA (cada 5 min, pg_cron). También vencen por fecha
--     (EXPIRADA_FECHA) o a los 30 días.
--  3. Si el cliente reserva ese negocio y día por su cuenta, su entrada pasa a CONVERTIDA.
--  4. Límite de 5 entradas activas por cliente en toda la plataforma.
--  5. El negocio ve el tamaño de la cola por día (sin datos de contacto, como pide el documento) con lista_espera_resumen().
-- Pendiente (no incluido, ver docs/remediacion): pasar el cupo al siguiente de la fila cuando vence la ventana, con revalidación
-- de disponibilidad real.
-- Zero Trust: funciones SECURITY DEFINER con search_path fijo; las internas solo service_role; el resumen exige acceso interno
-- al negocio dentro de la propia función. Los triggers nunca hacen fallar la operación que los dispara.

-- ── 1. Evento y plantillas ───────────────────────────────────────────────
insert into public.notificacion_evento (codigo, categoria, audiencia, esencial, descripcion_es, descripcion_en) values
  ('LISTA_ESPERA_CUPO', 'TRANSACCIONAL', 'CLIENTE', true, 'Se liberó un cupo de tu lista de espera', 'A spot from your waitlist opened up')
on conflict (codigo) do nothing;

with base(codigo, idioma, asunto, texto, html) as (values
  ('LISTA_ESPERA_CUPO', 'es', 'Se liberó un cupo en {{negocio}}', 'Tienes 15 minutos para reservar tu horario del {{fecha}}.',
   '<p>Se liberó un cupo en <strong>{{negocio}}</strong> para el {{fecha}}. Tienes <strong>15 minutos</strong> para reservarlo antes de que pase al siguiente en la fila.</p>'),
  ('LISTA_ESPERA_CUPO', 'en', 'A spot opened at {{negocio}}', 'You have 15 minutes to book your slot on {{fecha}}.',
   '<p>A spot opened at <strong>{{negocio}}</strong> for {{fecha}}. You have <strong>15 minutes</strong> to book it before it goes to the next person in line.</p>')
), filas as (
  select codigo, 'EMAIL'::text as canal, idioma, asunto, html as cuerpo from base
  union all select codigo, 'PUSH', idioma, asunto, texto from base
  union all select codigo, 'PANEL', idioma, asunto, texto from base
)
insert into public.notificacion_plantilla (codigo, canal, idioma, negocio_id, asunto, cuerpo, version, activa)
select f.codigo, f.canal, f.idioma, null, f.asunto, f.cuerpo, 1, true from filas f
where not exists (select 1 from public.notificacion_plantilla t
                  where t.codigo = f.codigo and t.canal = f.canal and t.idioma = f.idioma and t.negocio_id is null);

-- ── 2. Límite de 5 entradas activas por cliente ──────────────────────────
create or replace function public._trg_lista_espera_limite()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'ACTIVA' and (select count(*) from public.lista_espera
                                where cliente_id = new.cliente_id and estado in ('ACTIVA', 'NOTIFICADA')) >= 5 then
    raise exception 'LISTA_ESPERA_LIMITE' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public._trg_lista_espera_limite() from public, anon, authenticated;
drop trigger if exists trg_lista_espera_limite on public.lista_espera;
create trigger trg_lista_espera_limite before insert on public.lista_espera
  for each row execute function public._trg_lista_espera_limite();

-- ── 3. Aviso al liberarse un cupo ────────────────────────────────────────
create or replace function public._trg_reserva_libera_cupo()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_dia date; v_le public.lista_espera; v_neg text; v_slug text;
begin
  begin
    if old.estado in ('CONFIRMADA', 'PENDIENTE_PAGO') and new.estado = 'CANCELADA' and new.hora_inicio > now() then
      v_dia := (new.hora_inicio at time zone 'America/Bogota')::date;
      select le.* into v_le from public.lista_espera le
      where le.estado = 'ACTIVA' and le.negocio_id = new.negocio_id and le.sede_id = new.sede_id
        and v_dia between le.fecha_deseada_inicio and le.fecha_deseada_fin
        and (le.staff_id is null or le.staff_id = new.staff_id)
        and le.cliente_id <> new.cliente_id
      order by le.orden_fifo, le.id limit 1
      for update skip locked;
      if found then
        update public.lista_espera set estado = 'NOTIFICADA', notificado_at = now() where id = v_le.id;
        select nombre, slug into v_neg, v_slug from public.negocio where id = new.negocio_id;
        perform public._notif_encolar_canales('LISTA_ESPERA_CUPO', v_le.cliente_id, new.negocio_id,
          jsonb_build_object('negocio', coalesce(v_neg, 'StylerNow'), 'fecha', to_char(v_dia, 'DD/MM/YYYY'),
                             'ruta', '/negocio/' || coalesce(v_slug, '') || '/reservar'),
          'lista_espera:' || v_le.id::text || ':cupo:' || extract(epoch from new.updated_at)::bigint, array['PUSH', 'EMAIL']);
      end if;
    end if;
  exception when others then
    null; -- la cancelación jamás debe fallar por la lista de espera
  end;
  return null;
end $$;
revoke all on function public._trg_reserva_libera_cupo() from public, anon, authenticated;
drop trigger if exists trg_reserva_libera_cupo on public.reserva;
create trigger trg_reserva_libera_cupo after update of estado on public.reserva
  for each row execute function public._trg_reserva_libera_cupo();

-- ── 4. Conversión: el cliente reservó por su cuenta ──────────────────────
create or replace function public._trg_reserva_convierte_lista_espera()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.estado in ('CONFIRMADA', 'PENDIENTE_PAGO') and (tg_op = 'INSERT' or old.estado is distinct from new.estado) then
      update public.lista_espera set estado = 'CONVERTIDA'
      where cliente_id = new.cliente_id and negocio_id = new.negocio_id and sede_id = new.sede_id
        and estado in ('ACTIVA', 'NOTIFICADA')
        and (new.hora_inicio at time zone 'America/Bogota')::date between fecha_deseada_inicio and fecha_deseada_fin;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;
revoke all on function public._trg_reserva_convierte_lista_espera() from public, anon, authenticated;
drop trigger if exists trg_reserva_convierte_lista_espera on public.reserva;
create trigger trg_reserva_convierte_lista_espera after insert or update of estado on public.reserva
  for each row execute function public._trg_reserva_convierte_lista_espera();

-- ── 5. Vencimientos (ventana de 15 min, fecha pasada, 30 días) ───────────
create or replace function public.lista_espera_vencer()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ventana integer; v_fecha integer; v_viejas integer;
begin
  update public.lista_espera set estado = 'EXPIRADA_VENTANA'
  where estado = 'NOTIFICADA' and notificado_at <= now() - interval '15 minutes';
  get diagnostics v_ventana = row_count;
  update public.lista_espera set estado = 'EXPIRADA_FECHA'
  where estado in ('ACTIVA', 'NOTIFICADA') and fecha_deseada_fin < (now() at time zone 'America/Bogota')::date;
  get diagnostics v_fecha = row_count;
  update public.lista_espera set estado = 'EXPIRADA_FECHA'
  where estado = 'ACTIVA' and created_at <= now() - interval '30 days';
  get diagnostics v_viejas = row_count;
  return jsonb_build_object('ventana', v_ventana, 'fecha', v_fecha, 'antiguas', v_viejas);
end $$;
revoke all on function public.lista_espera_vencer() from public, anon, authenticated;
grant execute on function public.lista_espera_vencer() to service_role;

-- ── 6. Resumen para el negocio (tamaño de la cola, sin datos de contacto) ─
create or replace function public.lista_espera_resumen(p_negocio_id uuid)
returns table (sede_id uuid, fecha date, en_espera bigint, notificadas bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.tiene_acceso_interno(p_negocio_id), false) then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  return query
    select le.sede_id, d::date, count(*) filter (where le.estado = 'ACTIVA'), count(*) filter (where le.estado = 'NOTIFICADA')
    from public.lista_espera le
    cross join lateral generate_series(le.fecha_deseada_inicio, least(le.fecha_deseada_fin, le.fecha_deseada_inicio + 6), interval '1 day') d
    where le.negocio_id = p_negocio_id and le.estado in ('ACTIVA', 'NOTIFICADA') and d::date >= (now() at time zone 'America/Bogota')::date
    group by le.sede_id, d::date
    order by d::date, le.sede_id;
end $$;
revoke all on function public.lista_espera_resumen(uuid) from public, anon, authenticated;
grant execute on function public.lista_espera_resumen(uuid) to authenticated, service_role;

-- ── 7. Programación ──────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'lista_espera_vencer') then perform cron.unschedule('lista_espera_vencer'); end if;
  perform cron.schedule('lista_espera_vencer', '*/5 * * * *', $job$select public.lista_espera_vencer()$job$);
end $$;
