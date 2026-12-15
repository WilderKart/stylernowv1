-- 231 · Pagos directos: tipo de pago, importes excepcionales, revisión asignada y recordatorios por hitos (30–55 min)
--
-- 1. pago_reserva: tipo_pago (ANTICIPO/TOTAL), requiere_revision_monto y datos de la excepción del propietario.
-- 2. registrar_pago_directo_reserva: el servidor fija el monto ESPERADO (anticipo exacto o total exacto); lo declarado distinto → revisión.
-- 3. verificar_pago_reserva: solo confirma importes exactos. resolver_excepcion_monto_pago: solo el propietario, con motivo y monto recibido.
-- 4. saldo_pendiente_reserva: total − pagos VERIFICADOS (calculado, nunca guardado).
-- 5. pago_reserva_revision: «estoy revisando este pago» (5 min, renovable); informativo, no sustituye permisos ni la confirmación atómica.
-- 6. Recordatorios a la barbería en los minutos 30, 35, 40, 45, 50 y 55 desde el envío del comprobante (idempotentes por pago+hito),
--    cron cada minuto; el cron de la 227 (un solo aviso) se retira.
-- Reversión: 231_..._REVERSION.sql.txt
begin;

-- ════════ 1. Columnas ════════
alter table public.pago_reserva
  add column if not exists tipo_pago text check (tipo_pago is null or tipo_pago in ('ANTICIPO', 'TOTAL')),
  add column if not exists requiere_revision_monto boolean not null default false,
  add column if not exists excepcion_motivo text,
  add column if not exists excepcion_por uuid,
  add column if not exists excepcion_at timestamptz;

-- Datos existentes: lo que el cliente ya pagó se clasifica por su monto; lo que no encaja queda para revisión del propietario.
update public.pago_reserva p set
  tipo_pago = case when p.monto_reportado = p.monto_esperado then 'ANTICIPO'
                   when p.monto_reportado = (select r.monto_total from public.reserva r where r.id = p.reserva_id) then 'TOTAL' end
 where p.tipo_pago is null;
update public.pago_reserva p set
  monto_esperado = (select r.monto_total from public.reserva r where r.id = p.reserva_id)
 where p.estado = 'REPORTADO' and p.tipo_pago = 'TOTAL';
update public.pago_reserva set requiere_revision_monto = true where estado = 'REPORTADO' and tipo_pago is null;

create index if not exists pago_reserva_revision_monto_idx on public.pago_reserva (negocio_id) where requiere_revision_monto and estado = 'REPORTADO';

-- ════════ 2. Registrar (nueva firma: se retira la anterior para no dejar una sobrecarga ambigua) ════════
-- La firma anterior se conserva como envoltorio de compatibilidad (más abajo).
create or replace function public.registrar_pago_directo_reserva(
  p_reserva_id uuid, p_tipo_pago text, p_monto_reportado numeric, p_comprobante_url text, p_comprobante_hash text,
  p_medio_id uuid default null, p_referencia_transaccion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.reserva; m public.negocio_medio_pago_directo; v_id uuid; v_ref text; v_owner uuid;
  v_expirada boolean; v_recuperada boolean := true; v_rec jsonb;
  v_medio public.negocio_medio_pago; v_hay_nuevos boolean; v_refx text; v_notif uuid; v_esperado numeric; v_declarado numeric;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reserva where id = p_reserva_id for update;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  v_expirada := (r.estado = 'PENDIENTE_PAGO' and r.expira_at is not null and r.expira_at < now()) or (r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_EXPIRADO');
  if r.estado <> 'PENDIENTE_PAGO' and not v_expirada then raise exception 'RESERVA_NO_PAGABLE'; end if;
  if v_expirada then
    -- Venció el bloqueo pero el cliente ya transfirió: se intenta re-adquirir el MISMO turno; si ya no está libre, el comprobante se conserva igual.
    v_rec := public._reserva_recuperar_interno(r.id, null, null);
    v_recuperada := (v_rec ->> 'resultado') in ('RECUPERADA', 'VIGENTE');
    select * into r from public.reserva where id = r.id;
  end if;
  perform public._exigir_operativo(r.negocio_id);
  if exists (select 1 from public.pago where reserva_id = r.id and tipo = 'SENA' and estado = 'APROBADO') then raise exception 'PAGO_YA_PROCESADO'; end if;

  select exists (select 1 from public.negocio_medio_pago x where x.negocio_id = r.negocio_id and x.activo) into v_hay_nuevos;
  select * into m from public.negocio_medio_pago_directo where negocio_id = r.negocio_id;
  if not v_hay_nuevos and not (found and m.activo) then raise exception 'PAGO_DIRECTO_NO_DISPONIBLE'; end if;
  if v_hay_nuevos then
    if p_medio_id is null then raise exception 'MEDIO_REQUERIDO'; end if;
    select * into v_medio from public.negocio_medio_pago where id = p_medio_id and negocio_id = r.negocio_id and activo;
    if not found then raise exception 'MEDIO_NO_DISPONIBLE'; end if;
  end if;

  v_refx := nullif(btrim(coalesce(p_referencia_transaccion, '')), '');
  if v_refx is not null and (length(v_refx) < 3 or length(v_refx) > 60 or v_refx !~ '^[A-Za-z0-9 ._:/#-]+$') then raise exception 'REFERENCIA_INVALIDA'; end if;

  -- 231: el monto ESPERADO lo fija el servidor según lo elegido (anticipo exacto o total exacto); el cliente solo declara lo que transfirió.
  if p_tipo_pago is null or p_tipo_pago not in ('ANTICIPO', 'TOTAL') then raise exception 'TIPO_PAGO_INVALIDO'; end if;
  v_esperado := case when p_tipo_pago = 'TOTAL' then r.monto_total else r.monto_sena end;
  v_declarado := coalesce(p_monto_reportado, v_esperado);
  if v_declarado <= 0 or v_declarado > r.monto_total then raise exception 'MONTO_INVALIDO'; end if;
  if v_declarado < r.monto_sena then raise exception 'MONTO_MENOR_AL_ANTICIPO'; end if;
  if p_comprobante_hash is null or p_comprobante_hash !~ '^[0-9a-f]{64}$' then raise exception 'COMPROBANTE_INVALIDO'; end if;
  if p_comprobante_url is null or p_comprobante_url not like (r.negocio_id::text || '/' || r.id::text || '/%') then
    raise exception 'COMPROBANTE_INVALIDO';
  end if;

  -- 224: el archivo existe en el bucket privado y lo subió este mismo cliente.
  if not exists (select 1 from storage.objects o where o.bucket_id = 'pagos-directos' and o.name = p_comprobante_url
                   and o.owner_id = auth.uid()::text) then
    raise exception 'COMPROBANTE_NO_ENCONTRADO';
  end if;

  v_ref := 'CITA-' || upper(substr(replace(r.id::text, '-', ''), 1, 6));
  begin
    insert into public.pago_reserva (reserva_id, negocio_id, cliente_id, metodo, estado, monto_esperado, monto_reportado,
                                     comprobante_url, comprobante_hash, referencia_corta,
                                     medio_id, medio_tipo, medio_mascara, referencia_transaccion, tipo_pago, requiere_revision_monto)
    values (r.id, r.negocio_id, r.cliente_id, 'TRANSFERENCIA_DIRECTA', 'REPORTADO', v_esperado, v_declarado,
            p_comprobante_url, p_comprobante_hash, v_ref,
            v_medio.id, v_medio.tipo, v_medio.mascara, v_refx, p_tipo_pago, v_declarado is distinct from v_esperado)
    returning id into v_id;
  exception when unique_violation then
    if exists (select 1 from public.pago_reserva where reserva_id = r.id and metodo = 'TRANSFERENCIA_DIRECTA' and estado <> 'RECHAZADO') then
      raise exception 'PAGO_YA_REGISTRADO';
    end if;
    raise exception 'COMPROBANTE_DUPLICADO';
  end;

  if v_recuperada then
  begin
    -- 223: la cita queda pendiente de verificación; el turno sigue apartado hasta el plazo del negocio (60 min por defecto),
    -- contado desde este envío y sin pasar de la hora de la cita.
    update public.reserva set expira_at = least(now() + make_interval(mins => coalesce(m.plazo_verificacion_min, 60)), r.hora_inicio), updated_at = now() where id = r.id;
  exception when exclusion_violation then
    raise exception 'HORARIO_NO_DISPONIBLE';
  end;
  end if;

  perform public._auditar_pago('pago_reserva', v_id, 'PAGO_DIRECTO_REPORTADO', r.negocio_id, null, null,
    jsonb_build_object('reserva_id', r.id, 'tipo_pago', p_tipo_pago, 'monto_reportado', v_declarado, 'monto_esperado', v_esperado, 'referencia', v_ref,
                       'medio_tipo', v_medio.tipo));

  -- Aviso al propietario y a quienes pueden verificar en esa sede (in-app + push + correo). NO bloqueante.
  begin
    select n.owner_user_id into v_owner from public.negocio n where n.id = r.negocio_id;
    for v_notif in
      select distinct u from (
        select v_owner as u
        union all
        select v.staff_id from public.vinculo_staff_negocio v
         where v.negocio_id = r.negocio_id and v.estado = 'ACTIVO' and v.puede_verificar_pagos_directos
           and (v.es_admin or (v.es_guardian and v.sede_activa_id = r.sede_id))) q where u is not null
    loop
      perform public._notif_encolar_canales('NEGOCIO_PAGO_DIRECTO_REPORTADO', v_notif, r.negocio_id,
        public._notif_datos_reserva(r, true) || jsonb_build_object('monto', public._notif_monto(v_declarado, r.negocio_id), 'ruta', '/panel/pagos'),
        'pagodirecto:' || v_id::text || ':' || v_notif::text, array['EMAIL', 'PUSH', 'PANEL']);
    end loop;
  exception when others then
    null;
  end;
  return v_id;
end $$;
revoke all on function public.registrar_pago_directo_reserva(uuid, text, numeric, text, text, uuid, text) from public, anon;
grant execute on function public.registrar_pago_directo_reserva(uuid, text, numeric, text, text, uuid, text) to authenticated;

-- Compatibilidad: la firma anterior sigue existiendo (código desplegado antes de esta migración, pruebas antiguas) y delega en la nueva.
-- El tipo se deduce del monto declarado (total exacto → TOTAL; cualquier otro → ANTICIPO) y el ESPERADO lo sigue fijando el servidor.
create or replace function public.registrar_pago_directo_reserva(
  p_reserva_id uuid, p_monto_reportado numeric, p_comprobante_url text, p_comprobante_hash text,
  p_medio_id uuid default null, p_referencia_transaccion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_total numeric;
begin
  select monto_total into v_total from public.reserva where id = p_reserva_id and cliente_id = auth.uid();
  return public.registrar_pago_directo_reserva(p_reserva_id, case when p_monto_reportado is not distinct from v_total then 'TOTAL' else 'ANTICIPO' end,
           p_monto_reportado, p_comprobante_url, p_comprobante_hash, p_medio_id, p_referencia_transaccion);
end $$;
revoke all on function public.registrar_pago_directo_reserva(uuid, numeric, text, text, uuid, text) from public, anon;
grant execute on function public.registrar_pago_directo_reserva(uuid, numeric, text, text, uuid, text) to authenticated;

-- ════════ 5 (previa). Revisión asignada ════════
create table if not exists public.pago_reserva_revision (
  pago_id uuid primary key references public.pago_reserva(id) on delete cascade,
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  usuario_id uuid not null references auth.users(id) on delete cascade,
  tomada_at timestamptz not null default now(),
  expira_at timestamptz not null
);
create index if not exists pago_reserva_revision_negocio_idx on public.pago_reserva_revision (negocio_id);
create index if not exists pago_reserva_revision_usuario_idx on public.pago_reserva_revision (usuario_id);
alter table public.pago_reserva_revision enable row level security;
revoke all on public.pago_reserva_revision from public, anon, authenticated;

-- ════════ 3. Verificar (solo importes exactos) y excepción del propietario ════════
create or replace function public.verificar_pago_reserva(p_pago_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.pago_reserva; r public.reserva; v_rol text;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into p from public.pago_reserva where id = p_pago_id for update;
  if not found then raise exception 'PAGO_NO_ENCONTRADO'; end if;
  select * into r from public.reserva where id = p.reserva_id for update;
  if not public.puede_verificar_pago_directo(p.negocio_id, r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if p.estado = 'VERIFICADO' then return; end if;
  if p.estado <> 'REPORTADO' then raise exception 'PAGO_NO_VERIFICABLE'; end if;
  -- 231: un importe distinto al esperado nunca se confirma por la vía normal; lo resuelve el propietario (resolver_excepcion_monto_pago).
  if p.requiere_revision_monto or p.monto_reportado is distinct from p.monto_esperado then raise exception 'REQUIERE_REVISION_MONTO'; end if;

  v_rol := public._rol_verificador(p.negocio_id, r.sede_id);
  delete from public.pago_reserva_revision where pago_id = p.id;
  update public.pago_reserva set estado = 'VERIFICADO', revisado_por = auth.uid(), revisado_at = now(),
         monto_confirmado = p.monto_reportado, revisado_rol = v_rol, revisado_sede_id = r.sede_id
   where id = p.id;

  -- Solo se confirma una cita que sigue apartada. Si ya venció o se canceló, el pago queda registrado como recibido
  -- (el negocio debe devolverlo o acordar con el cliente) pero la cita no revive: el turno pudo tomarlo otra persona.
  if r.estado = 'PENDIENTE_PAGO' then
    begin
      update public.reserva set estado = 'CONFIRMADA', expira_at = null, updated_at = now() where id = r.id;
    exception when exclusion_violation then
      raise exception 'HORARIO_NO_DISPONIBLE';
    end;
    begin
      perform public._notificar(r.cliente_id, 'CITA_CONFIRMADA', 'Reserva confirmada',
        'La barbería confirmó tu pago. Tu cita está agendada correctamente.',
        'Booking confirmed', 'The business confirmed your payment. Your appointment is scheduled.',
        r.id, r.negocio_id, 'pago_verificado:' || r.id::text);
    exception when others then
      null;
    end;
  end if;

  perform public._auditar_pago('pago_reserva', p.id, 'PAGO_DIRECTO_VERIFICADO', p.negocio_id, null,
    jsonb_build_object('estado', p.estado, 'reserva_estado', r.estado),
    jsonb_build_object('estado', 'VERIFICADO', 'reserva_id', p.reserva_id, 'rol', v_rol, 'sede_id', r.sede_id,
                       'monto_confirmado', p.monto_reportado,
                       'reserva_estado', case when r.estado = 'PENDIENTE_PAGO' then 'CONFIRMADA' else r.estado::text end));
end $$;
revoke all on function public.verificar_pago_reserva(uuid) from public, anon;
grant execute on function public.verificar_pago_reserva(uuid) to authenticated;

create or replace function public.resolver_excepcion_monto_pago(p_pago_id uuid, p_monto_recibido numeric, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.pago_reserva; r public.reserva; v_rol text;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into p from public.pago_reserva where id = p_pago_id for update;
  if not found then raise exception 'PAGO_NO_ENCONTRADO'; end if;
  select * into r from public.reserva where id = p.reserva_id for update;
  -- Solo el PROPIETARIO resuelve diferencias de monto (los administradores y guardianes confirman únicamente importes exactos).
  if not coalesce(public.is_barberia_de(p.negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_motivo is null or length(btrim(p_motivo)) < 10 or length(btrim(p_motivo)) > 300 then raise exception 'MOTIVO_REQUERIDO'; end if;
  if p_monto_recibido is null or p_monto_recibido <= 0 then raise exception 'MONTO_INVALIDO'; end if;
  if p_monto_recibido < r.monto_sena then raise exception 'MONTO_INFERIOR_AL_ANTICIPO'; end if;
  if p_monto_recibido > r.monto_total then raise exception 'MONTO_SUPERIOR_AL_TOTAL'; end if;
  if p.estado = 'VERIFICADO' then return; end if;
  if p.estado <> 'REPORTADO' then raise exception 'PAGO_NO_VERIFICABLE'; end if;
  
  v_rol := public._rol_verificador(p.negocio_id, r.sede_id);
  delete from public.pago_reserva_revision where pago_id = p.id;
  update public.pago_reserva set estado = 'VERIFICADO', revisado_por = auth.uid(), revisado_at = now(),
         monto_confirmado = p_monto_recibido, revisado_rol = v_rol, revisado_sede_id = r.sede_id,
         requiere_revision_monto = false, excepcion_motivo = btrim(p_motivo), excepcion_por = auth.uid(), excepcion_at = now()
   where id = p.id;

  -- Solo se confirma una cita que sigue apartada. Si ya venció o se canceló, el pago queda registrado como recibido
  -- (el negocio debe devolverlo o acordar con el cliente) pero la cita no revive: el turno pudo tomarlo otra persona.
  if r.estado = 'PENDIENTE_PAGO' then
    begin
      update public.reserva set estado = 'CONFIRMADA', expira_at = null, updated_at = now() where id = r.id;
    exception when exclusion_violation then
      raise exception 'HORARIO_NO_DISPONIBLE';
    end;
    begin
      perform public._notificar(r.cliente_id, 'CITA_CONFIRMADA', 'Reserva confirmada',
        'La barbería confirmó tu pago. Tu cita está agendada correctamente.',
        'Booking confirmed', 'The business confirmed your payment. Your appointment is scheduled.',
        r.id, r.negocio_id, 'pago_verificado:' || r.id::text);
    exception when others then
      null;
    end;
  end if;

  perform public._auditar_pago('pago_reserva', p.id, 'PAGO_DIRECTO_EXCEPCION_MONTO', p.negocio_id, null,
    jsonb_build_object('estado', p.estado, 'reserva_estado', r.estado),
    jsonb_build_object('estado', 'VERIFICADO', 'reserva_id', p.reserva_id, 'rol', v_rol, 'sede_id', r.sede_id,
                       'monto_esperado', p.monto_esperado, 'monto_declarado', p.monto_reportado, 'monto_confirmado', p_monto_recibido,
                       'motivo', btrim(p_motivo),
                       'reserva_estado', case when r.estado = 'PENDIENTE_PAGO' then 'CONFIRMADA' else r.estado::text end));
end $$;
revoke all on function public.resolver_excepcion_monto_pago(uuid, numeric, text) from public, anon;
grant execute on function public.resolver_excepcion_monto_pago(uuid, numeric, text) to authenticated;

-- ════════ 4. Saldo pendiente calculado (invoker: respeta RLS de reserva y pago_reserva) ════════
create or replace function public.saldo_pendiente_reserva(p_reserva_id uuid)
returns numeric language sql stable security invoker set search_path = public as $$
  select greatest(r.monto_total - coalesce((select sum(p.monto_confirmado) from public.pago_reserva p
                                             where p.reserva_id = r.id and p.estado = 'VERIFICADO'), 0), 0)
    from public.reserva r where r.id = p_reserva_id;
$$;
revoke all on function public.saldo_pendiente_reserva(uuid) from public, anon;
grant execute on function public.saldo_pendiente_reserva(uuid) to authenticated;

-- ════════ 5. «Estoy revisando este pago» ════════
create or replace function public.tomar_revision_pago(p_pago_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.pago_reserva; r public.reserva; v public.pago_reserva_revision; v_nombre text; v_dueno boolean;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into p from public.pago_reserva where id = p_pago_id;
  if not found then raise exception 'PAGO_NO_ENCONTRADO'; end if;
  select * into r from public.reserva where id = p.reserva_id;
  if not public.puede_verificar_pago_directo(p.negocio_id, r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if p.estado <> 'REPORTADO' then raise exception 'PAGO_NO_VERIFICABLE'; end if;
  v_dueno := coalesce(public.is_barberia_de(p.negocio_id), false);
  insert into public.pago_reserva_revision as x (pago_id, negocio_id, usuario_id, tomada_at, expira_at)
  values (p.id, p.negocio_id, auth.uid(), now(), now() + interval '5 minutes')
  on conflict (pago_id) do update
     set usuario_id = excluded.usuario_id, tomada_at = case when x.usuario_id = excluded.usuario_id then x.tomada_at else now() end,
         expira_at = excluded.expira_at
   where x.usuario_id = auth.uid() or x.expira_at <= now() or v_dueno
  returning * into v;
  if not found then
    select * into v from public.pago_reserva_revision where pago_id = p.id;
    select pf.nombre into v_nombre from public.perfil pf where pf.id = v.usuario_id;
    raise exception 'REVISION_EN_CURSO:%', coalesce(v_nombre, 'otra persona');
  end if;
  select pf.nombre into v_nombre from public.perfil pf where pf.id = v.usuario_id;
  return jsonb_build_object('pago_id', v.pago_id, 'usuario_id', v.usuario_id, 'nombre', v_nombre, 'expira_at', v.expira_at, 'mia', true);
end $$;
revoke all on function public.tomar_revision_pago(uuid) from public, anon;
grant execute on function public.tomar_revision_pago(uuid) to authenticated;

create or replace function public.soltar_revision_pago(p_pago_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  delete from public.pago_reserva_revision x
   where x.pago_id = p_pago_id and (x.usuario_id = auth.uid() or coalesce(public.is_barberia_de(x.negocio_id), false));
end $$;
revoke all on function public.soltar_revision_pago(uuid) from public, anon;
grant execute on function public.soltar_revision_pago(uuid) to authenticated;

-- Revisiones vigentes de los pagos que quien consulta PUEDE verificar (nadie más las ve).
create or replace function public.revisiones_pagos_activas()
returns table (pago_id uuid, usuario_id uuid, nombre text, expira_at timestamptz, mia boolean)
language sql stable security definer set search_path = public as $$
  select x.pago_id, x.usuario_id, pf.nombre, x.expira_at, x.usuario_id = auth.uid()
    from public.pago_reserva_revision x
    join public.pago_reserva p on p.id = x.pago_id
    join public.reserva r on r.id = p.reserva_id
    left join public.perfil pf on pf.id = x.usuario_id
   where auth.uid() is not null and x.expira_at > now() and p.estado = 'REPORTADO'
     and public.puede_verificar_pago_directo(p.negocio_id, r.sede_id);
$$;
revoke all on function public.revisiones_pagos_activas() from public, anon;
grant execute on function public.revisiones_pagos_activas() to authenticated;

-- ════════ 6. Recordatorios por hitos ════════
create table if not exists public.pago_directo_aviso_hito (
  pago_id uuid not null references public.pago_reserva(id) on delete cascade,
  hito_min integer not null check (hito_min in (30, 35, 40, 45, 50, 55)),
  estado text not null check (estado in ('ENVIADO', 'OMITIDO')),
  created_at timestamptz not null default now(),
  primary key (pago_id, hito_min)
);
alter table public.pago_directo_aviso_hito enable row level security;
revoke all on public.pago_directo_aviso_hito from public, anon, authenticated;

create or replace function public.notif_pago_directo_hitos()
returns integer language plpgsql security definer set search_path = public as $$
declare
  x record; v_tz text; v_owner uuid; v_hito integer; v_ins integer; v_min integer; v_notif uuid; n integer := 0;
begin
  for x in
    select p.id as pago_id, p.monto_reportado, p.created_at as pago_at, r as reserva,
           floor(extract(epoch from (now() - p.created_at)) / 60)::integer as trans
      from public.pago_reserva p join public.reserva r on r.id = p.reserva_id
     where p.metodo = 'TRANSFERENCIA_DIRECTA' and p.estado = 'REPORTADO'
       and r.estado = 'PENDIENTE_PAGO' and r.expira_at is not null and r.expira_at > now()
       and now() - p.created_at >= interval '30 minutes'
     limit 500
  loop
    begin
      v_hito := (least(x.trans, 55) / 5) * 5;          -- el hito vigente más reciente
      if v_hito < 30 then continue; end if;
      -- Si el cron se retrasó, los hitos anteriores no se envían juntos: quedan registrados como omitidos.
      insert into public.pago_directo_aviso_hito (pago_id, hito_min, estado)
        select x.pago_id, h, 'OMITIDO' from generate_series(30, v_hito - 5, 5) h on conflict do nothing;
      insert into public.pago_directo_aviso_hito (pago_id, hito_min, estado) values (x.pago_id, v_hito, 'ENVIADO') on conflict do nothing;
      get diagnostics v_ins = row_count;
      if v_ins = 0 then continue; end if;               -- ya enviado
      select n2.owner_user_id into v_owner from public.negocio n2 where n2.id = (x.reserva).negocio_id;
      select coalesce(s.zona_horaria, 'America/Bogota') into v_tz from public.sede s where s.id = (x.reserva).sede_id;
      v_min := greatest(1, ceil(extract(epoch from ((x.reserva).expira_at - now())) / 60)::integer);
      for v_notif in
        select distinct u from (
          select v_owner as u
          union all
          select v.staff_id from public.vinculo_staff_negocio v
           where v.negocio_id = (x.reserva).negocio_id and v.estado = 'ACTIVO' and v.puede_verificar_pagos_directos
             and (v.es_admin or (v.es_guardian and v.sede_activa_id = (x.reserva).sede_id))) q where u is not null
      loop
        if public._notif_encolar_canales('NEGOCIO_PAGO_DIRECTO_POR_VENCER', v_notif, (x.reserva).negocio_id,
             public._notif_datos_reserva(x.reserva, true)
               || jsonb_build_object('monto', public._notif_monto(x.monto_reportado, (x.reserva).negocio_id),
                                     'vence', to_char((x.reserva).expira_at at time zone coalesce(v_tz, 'America/Bogota'), 'HH24:MI'),
                                     'minutos', v_min::text, 'ruta', '/panel/pagos'),
             'pagodirecto_hito:' || x.pago_id::text || ':' || v_hito::text || ':' || v_notif::text, array['EMAIL', 'PUSH', 'PANEL']) > 0 then
          n := n + 1;
        end if;
      end loop;
    exception when others then
      null;   -- un aviso fallido no detiene los demás
    end;
  end loop;
  return n;
end $$;
revoke all on function public.notif_pago_directo_hitos() from public, anon, authenticated;
grant execute on function public.notif_pago_directo_hitos() to service_role;

-- El generador de la 227 (un solo aviso) queda sin efecto para que no duplique avisos.
create or replace function public.notif_pago_directo_por_vencer() returns integer language sql as $$ select 0 $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pago_directo_por_vencer') then perform cron.unschedule('pago_directo_por_vencer'); end if;
    if exists (select 1 from cron.job where jobname = 'pago_directo_hitos') then perform cron.unschedule('pago_directo_hitos'); end if;
    perform cron.schedule('pago_directo_hitos', '* * * * *', 'select public.notif_pago_directo_hitos()');
  end if;
end $$;

commit;
