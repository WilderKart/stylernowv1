-- 219 — Cobros PROPIOS de StylerNow: intentos individuales, rechazo→aprobación, doble cobro y prorrata de mejora.
--
-- Defecto corregido (auditoría 2026-12-03, MP-1/MP-2): `aplicar_evento_pago` trataba RECHAZADO como estado final. Checkout Pro
-- permite reintentar en la misma preferencia, así que la aprobación posterior se descartaba (dinero cobrado, servicio sin activar).
--
-- Alcance deliberadamente acotado: la nueva lógica solo actúa sobre cobros cuyo beneficiario es StylerNow
-- (SUSCRIPCION, PAQUETE_CREDITOS_IA, PAQUETE_CONVERSACIONES_WHATSAPP, sin reserva ni cuenta OAuth de un negocio). Señas, saldos,
-- propinas, gift cards, membresías y reservas se delegan SIN CAMBIOS a la función anterior (renombrada _aplicar_evento_pago_base).
--
-- OJO para migraciones futuras: la lógica por concepto vive ahora en public._aplicar_evento_pago_base; los parches con
-- pg_get_functiondef deben apuntar a esa función, no a la envoltura.
--
-- Zero Trust: funciones SECURITY DEFINER, revocadas de public, anon y authenticated (son independientes).
-- Reversión: 219_pagos_plataforma_intentos_y_revision_REVERSION.sql.txt

begin;
set local lock_timeout = '5s';

-- ── 1. ¿Es un cobro propio de StylerNow? (única definición, usada también por facturación) ────────────
-- `cuenta_cobro = 'PLATAFORMA'` NO basta: la 119 marcó así pagos históricos de reservas. Se exige tipo autorizado, sin reserva y
-- sin conexión OAuth de un negocio.
create or replace function public._pago_es_ingreso_stylernow(p public.pago)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(
    p.tipo::text in ('SUSCRIPCION', 'PAQUETE_CREDITOS_IA', 'PAQUETE_CONVERSACIONES_WHATSAPP')
    and p.reserva_id is null
    and p.conexion_pago_id is null
    and p.cuenta_cobro = 'PLATAFORMA'
    and p.negocio_id is not null, false)
$$;
revoke all on function public._pago_es_ingreso_stylernow(public.pago) from public, anon, authenticated;

-- Qué obligación cubre un cobro: PLAN y UPGRADE compiten por la misma (el plan); las recargas, por el mismo paquete o compra.
create or replace function public._pago_obligacion(p public.pago)
returns text language sql immutable set search_path = public as $$
  select case
    when p.tipo::text = 'SUSCRIPCION' and coalesce(p.metadata->>'concepto', 'UPGRADE') in ('PLAN', 'UPGRADE') then 'PLAN'
    when p.tipo::text = 'SUSCRIPCION' then coalesce(p.metadata->>'concepto', '') || ':' || coalesce(p.metadata->>'paquete_id', p.metadata->>'modo', p.metadata->>'lote_id', '')
    else p.tipo::text || ':' || coalesce(p.metadata->>'compra_id', p.metadata->>'paquete_id', p.metadata->>'creditos', '')
  end
$$;
revoke all on function public._pago_obligacion(public.pago) from public, anon, authenticated;

-- ── 2. Intentos de pago (uno por transacción de la pasarela) ─────────────────────────────────────────
create table if not exists public.pago_intento (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references public.pago(id),
  proveedor text not null default 'MERCADOPAGO',
  id_transaccion text not null,
  estado public.pago_estado not null,
  monto numeric(14,2),
  live_mode boolean,
  detalle jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (proveedor, id_transaccion)
);
create index if not exists pago_intento_pago_idx on public.pago_intento (pago_id, created_at);

-- ── 3. Casos de conciliación que decide una persona ──────────────────────────────────────────────────
create table if not exists public.pago_revision (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references public.pago(id),
  negocio_id uuid references public.negocio(id),
  tipo text not null check (tipo in ('DOBLE_COBRO', 'PAGO_TARDIO_SUSTITUIDO', 'MONTO_NO_COINCIDE', 'CUENTA_NO_COINCIDE',
                                     'ENTORNO_NO_COINCIDE', 'REEMBOLSO_EXTERNO', 'CONTRACARGO', 'REEMBOLSO_EXCEDE')),
  id_transaccion text not null default '',
  estado text not null default 'ABIERTO' check (estado in ('ABIERTO', 'RESUELTO')),
  detalle jsonb not null default '{}'::jsonb,
  decision text,
  resuelto_por uuid,
  resuelto_at timestamptz,
  created_at timestamptz not null default now(),
  unique (pago_id, tipo, id_transaccion)
);
create index if not exists pago_revision_abiertos_idx on public.pago_revision (created_at) where estado = 'ABIERTO';

create index if not exists pago_revision_negocio_idx on public.pago_revision (negocio_id);
alter table public.pago_revision add column if not exists avisado_at timestamptz;

create table if not exists public.pago_revision_evento (
  id bigserial primary key,
  revision_id uuid not null references public.pago_revision(id),
  accion text not null,
  actor_id uuid,
  detalle jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pago_revision_evento_revision_idx on public.pago_revision_evento (revision_id);
drop trigger if exists trg_pago_revision_evento_inmutable on public.pago_revision_evento;
create trigger trg_pago_revision_evento_inmutable before update or delete on public.pago_revision_evento
  for each row execute function public.trg_fila_inmutable();

alter table public.pago_intento enable row level security;
alter table public.pago_revision enable row level security;
alter table public.pago_revision_evento enable row level security;
drop policy if exists pago_intento_supersu on public.pago_intento;
create policy pago_intento_supersu on public.pago_intento for select to authenticated using (public.is_supersu());
drop policy if exists pago_revision_supersu on public.pago_revision;
create policy pago_revision_supersu on public.pago_revision for select to authenticated using (public.is_supersu());
drop policy if exists pago_revision_evento_supersu on public.pago_revision_evento;
create policy pago_revision_evento_supersu on public.pago_revision_evento for select to authenticated using (public.is_supersu());
revoke all on public.pago_intento, public.pago_revision, public.pago_revision_evento from public, anon, authenticated, service_role;
grant select on public.pago_intento, public.pago_revision, public.pago_revision_evento to authenticated, service_role;
revoke all on sequence public.pago_revision_evento_id_seq from public, anon, authenticated;

create or replace function public.pago_revision_abrir(p_pago_id uuid, p_tipo text, p_id_transaccion text default '', p_detalle jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare p public.pago; v_neg uuid; v_id uuid;
begin
  select * into p from public.pago where id = p_pago_id;
  -- La cola de revisión es de los cobros de StylerNow; los flujos de las barberías conservan su propio tratamiento.
  if not found or not public._pago_es_ingreso_stylernow(p) then return null; end if;
  v_neg := p.negocio_id;
  insert into public.pago_revision (pago_id, negocio_id, tipo, id_transaccion, detalle)
  values (p_pago_id, v_neg, p_tipo, coalesce(p_id_transaccion, ''), coalesce(p_detalle, '{}'::jsonb))
  on conflict (pago_id, tipo, id_transaccion) do nothing
  returning id into v_id;
  if v_id is not null then
    insert into public.pago_revision_evento (revision_id, accion, detalle) values (v_id, 'ABIERTO', p_detalle);
    insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
    values ('pago', p_pago_id, 'PAGO_EN_REVISION', 'SISTEMA', v_neg, jsonb_build_object('tipo', p_tipo, 'id_transaccion', p_id_transaccion));
  elsif p_tipo = 'CONTRACARGO' and p_detalle->>'estado' = 'charged_back' then
    -- Una disputa que pasa de mediación a contracargo es un hecho nuevo: el caso vuelve a decidirse y a avisarse. La decisión
    -- anterior queda en el historial. Los avisos repetidos del mismo contracargo no lo reabren.
    with previo as (select r.id, r.estado, r.decision, r.detalle from public.pago_revision r
                     where r.pago_id = p_pago_id and r.tipo = p_tipo and r.id_transaccion = coalesce(p_id_transaccion, '')
                       and r.detalle->>'estado' is distinct from 'charged_back' for update),
    cambio as (update public.pago_revision v set estado = 'ABIERTO', decision = null, resuelto_por = null, resuelto_at = null,
                      avisado_at = null, detalle = v.detalle || p_detalle
                 from previo where v.id = previo.id returning v.id)
    insert into public.pago_revision_evento (revision_id, accion, detalle)
    select previo.id, 'REABIERTO', jsonb_build_object('estado_anterior', previo.estado, 'decision_anterior', previo.decision,
             'disputa_anterior', previo.detalle->>'estado', 'disputa', 'charged_back')
      from previo join cambio on cambio.id = previo.id
    returning revision_id into v_id;
    if v_id is not null then
      insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
      values ('pago', p_pago_id, 'PAGO_EN_REVISION', 'SISTEMA', v_neg, jsonb_build_object('tipo', p_tipo, 'id_transaccion', p_id_transaccion, 'reabierto', true));
    end if;
  end if;
  return v_id;
end $$;
revoke all on function public.pago_revision_abrir(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.pago_revision_abrir(uuid, text, text, jsonb) to service_role;

create or replace function public.pago_revision_resolver(p_id uuid, p_decision text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 10 then raise exception 'MOTIVO_REQUERIDO'; end if;
  if coalesce(p_decision, '') not in ('REINTEGRAR', 'APLICAR_MANUALMENTE', 'SIN_ACCION', 'NOTA_CREDITO') then raise exception 'DECISION_INVALIDA'; end if;
  update public.pago_revision set estado = 'RESUELTO', decision = p_decision, resuelto_por = auth.uid(), resuelto_at = now()
   where id = p_id and estado = 'ABIERTO';
  if not found then raise exception 'REVISION_NO_ABIERTA'; end if;
  insert into public.pago_revision_evento (revision_id, accion, actor_id, detalle)
  values (p_id, 'RESUELTO', auth.uid(), jsonb_build_object('decision', p_decision, 'motivo', left(p_motivo, 500)));
end $$;
revoke all on function public.pago_revision_resolver(uuid, text, text) from public, anon, authenticated;
grant execute on function public.pago_revision_resolver(uuid, text, text) to authenticated;

-- Casos abiertos que aún no se han avisado al equipo: cada uno se entrega una sola vez (no depende de que la facturación esté activa).
create or replace function public.pago_revision_tomar_avisos(p_limite int default 50)
returns table (tipo_caso text) language sql security definer set search_path = public as $$
  with c as (select r.id from public.pago_revision r where r.estado = 'ABIERTO' and r.avisado_at is null
              order by r.created_at limit least(greatest(coalesce(p_limite, 50), 1), 200) for update skip locked)
  update public.pago_revision v set avisado_at = now() from c where v.id = c.id returning v.tipo
$$;
revoke all on function public.pago_revision_tomar_avisos(int) from public, anon, authenticated;
grant execute on function public.pago_revision_tomar_avisos(int) to service_role;

-- ── 4. Envoltura de aplicar_evento_pago ──────────────────────────────────────────────────────────────
do $$
begin
  if to_regprocedure('public._aplicar_evento_pago_base(uuid,text,public.pago_estado,jsonb)') is null then
    alter function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) rename to _aplicar_evento_pago_base;
  end if;
end $$;
revoke all on function public._aplicar_evento_pago_base(uuid, text, public.pago_estado, jsonb) from public, anon, authenticated, service_role;

create or replace function public.aplicar_evento_pago(p_pago_id uuid, p_id_transaccion text, p_estado public.pago_estado, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pago public.pago;
  v_tx text := nullif(btrim(coalesce(p_id_transaccion, '')), '');
  v_concepto text;
  v_monto numeric;
  v_live boolean;
  v_otro uuid;
  v_caso text;
  v_bloqueo text;
begin
  select * into v_pago from public.pago where id = p_pago_id for update;
  -- Disputa resuelta a favor: la misma transacción vuelve a aprobada. El beneficio YA se entregó (solo se disputa un cobro
  -- aplicado), así que se restaura el estado sin pasar por la función base ni reactivar nada.
  if found and v_pago.estado = 'EN_DISPUTA' and p_estado = 'APROBADO'
     and (v_tx is null or v_pago.id_transaccion_pasarela is not distinct from v_tx) then
    if v_tx is null then return jsonb_build_object('procesado', false, 'motivo', 'TRANSACCION_NO_COINCIDE', 'requiere_reembolso', false); end if;
    update public.pago set estado = case when coalesce(monto_reembolsado, 0) > 0 then 'REEMBOLSADO_PARCIAL' else 'APROBADO' end::public.pago_estado,
           updated_at = now() where id = p_pago_id;
    insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_antes, payload_despues)
    values ('pago', p_pago_id, 'PAGO_DISPUTA_RESUELTA', 'SISTEMA', v_pago.negocio_id,
            jsonb_build_object('estado', 'EN_DISPUTA'), jsonb_build_object('id_transaccion', v_tx));
    return jsonb_build_object('procesado', false, 'motivo', 'DISPUTA_RESUELTA_SIN_REAPLICAR', 'requiere_reembolso', false,
                              'reserva_id', v_pago.reserva_id);
  end if;
  if not found or not public._pago_es_ingreso_stylernow(v_pago) then
    return public._aplicar_evento_pago_base(p_pago_id, p_id_transaccion, p_estado, p_payload);
  end if;
  v_concepto := coalesce(v_pago.metadata->>'concepto', '');

  -- Evidencia por intento: nunca se pierde, aunque el cobro cambie de estado después.
  if v_tx is not null then
    begin v_monto := nullif(p_payload->>'transaction_amount', '')::numeric; exception when others then v_monto := null; end;
    begin v_live := (p_payload->>'live_mode')::boolean; exception when others then v_live := null; end;
    insert into public.pago_intento (pago_id, id_transaccion, estado, monto, live_mode, detalle)
    values (p_pago_id, v_tx, p_estado, v_monto, v_live,
            jsonb_strip_nulls(jsonb_build_object('status', p_payload->>'status', 'status_detail', p_payload->>'status_detail',
                                                 'payment_type_id', p_payload->>'payment_type_id')))
    on conflict (proveedor, id_transaccion) do update
      set estado = case when public.pago_intento.estado = 'APROBADO' then public.pago_intento.estado else excluded.estado end,
          updated_at = now();
  end if;

  -- Barberos adicionales ya trata duplicados y pagos tardíos en su propia ruta (174/175).
  if v_concepto = 'STAFF_EXTRA' then
    return public._aplicar_evento_pago_base(p_pago_id, p_id_transaccion, p_estado, p_payload);
  end if;

  -- Segundo cargo APROBADO distinto sobre una intención ya cobrada (en cualquier estado posterior: aprobado, reembolsado…).
  if p_estado = 'APROBADO' and v_pago.estado not in ('PENDIENTE', 'RECHAZADO') and v_tx is not null
     and v_pago.id_transaccion_pasarela is not null and v_pago.id_transaccion_pasarela <> v_tx then
    perform public.pago_revision_abrir(p_pago_id, 'DOBLE_COBRO', v_tx,
      jsonb_build_object('transaccion_aplicada', v_pago.id_transaccion_pasarela, 'transaccion_adicional', v_tx,
                         'monto_cobro', v_pago.monto, 'monto_adicional', p_payload->>'transaction_amount'));
    return jsonb_build_object('procesado', false, 'motivo', 'DOBLE_COBRO_EN_REVISION', 'requiere_reembolso', false);
  end if;

  if p_estado = 'APROBADO' and v_pago.estado in ('PENDIENTE', 'RECHAZADO') and v_tx is not null then
    if v_pago.metadata ? 'cerrado_por' then
      -- Un aviso repetido de la misma transacción no abre un segundo caso.
      select r.tipo into v_caso from public.pago_revision r
       where r.pago_id = p_pago_id and r.id_transaccion = v_tx and r.tipo in ('DOBLE_COBRO', 'PAGO_TARDIO_SUSTITUIDO') limit 1;
      if v_caso is null then
        perform public.pago_revision_abrir(p_pago_id, 'PAGO_TARDIO_SUSTITUIDO', v_tx, jsonb_build_object('motivo', 'COBRO_CERRADO'));
      end if;
      return jsonb_build_object('procesado', false, 'requiere_reembolso', false,
        'motivo', case when v_caso = 'DOBLE_COBRO' then 'DOBLE_COBRO_EN_REVISION' else 'PAGO_TARDIO_EN_REVISION' end);
    end if;
    -- Misma obligación pagada dos veces, SIN importar el orden de llegada: hay otro cobro aprobado DESPUÉS de que este se creara
    -- (ambos estuvieron abiertos a la vez) y alguno de los dos pasó por un rechazo. Las aprobaciones de un negocio se serializan.
    perform pg_advisory_xact_lock(hashtextextended('cobro-stylernow:' || v_pago.negocio_id::text, 0));
    select x.id into v_otro from public.pago x
     where x.negocio_id = v_pago.negocio_id and x.id <> v_pago.id
       and x.estado in ('APROBADO', 'REEMBOLSADO_PARCIAL')
       and x.procesado_at >= v_pago.created_at
       and public._pago_obligacion(x) = public._pago_obligacion(v_pago)
       -- El estado del propio cobro cubre los rechazos anteriores a esta migración, que no tienen fila en pago_intento.
       and (v_pago.estado = 'RECHAZADO'
            or exists (select 1 from public.pago_intento i where i.pago_id in (x.id, v_pago.id) and i.estado = 'RECHAZADO'))
     limit 1;
    if v_otro is not null then
      perform public.pago_revision_abrir(p_pago_id, 'DOBLE_COBRO', v_tx,
        jsonb_build_object('otro_pago', v_otro, 'obligacion', public._pago_obligacion(v_pago), 'monto_adicional', p_payload->>'transaction_amount'));
      -- No activa nada y queda cerrado: el dinero consta en pago_intento y decide una persona.
      update public.pago set estado = 'RECHAZADO', procesado_at = coalesce(procesado_at, now()), updated_at = now(),
             metadata = metadata || jsonb_build_object('cerrado_por', 'DOBLE_COBRO')
       where id = p_pago_id;
      return jsonb_build_object('procesado', false, 'motivo', 'DOBLE_COBRO_EN_REVISION', 'requiere_reembolso', false);
    end if;
    -- Rechazo y luego aprobación en la misma preferencia: la aprobación auténtica se procesa.
    if v_pago.estado = 'RECHAZADO' then
      -- Reabrir nunca deshace una decisión posterior (suspensión, cancelación, activación manual) ni revive cobros viejos.
      v_bloqueo := case
        when v_pago.created_at < now() - interval '7 days' then 'COBRO_ANTIGUO'
        when exists (select 1 from public.negocio g where g.id = v_pago.negocio_id and g.estado <> 'ACTIVO') then 'NEGOCIO_NO_ACTIVO'
        when public._pago_obligacion(v_pago) = 'PLAN' and exists (select 1 from public.suscripcion s where s.negocio_id = v_pago.negocio_id
               and (s.estado = 'CANCELADA' or s.activacion_manual
                    or (s.estado = 'SUSPENDIDA' and coalesce(s.suspendido_causa, 'IMPAGO') <> 'IMPAGO'))) then 'SUSCRIPCION_NO_ADMITE_COBRO'
      end;
      if v_bloqueo is not null then
        perform public.pago_revision_abrir(p_pago_id, 'PAGO_TARDIO_SUSTITUIDO', v_tx,
          jsonb_build_object('motivo', v_bloqueo, 'monto_adicional', p_payload->>'transaction_amount'));
        update public.pago set metadata = metadata || jsonb_build_object('cerrado_por', 'REVISION'), updated_at = now() where id = p_pago_id;
        return jsonb_build_object('procesado', false, 'motivo', 'PAGO_TARDIO_EN_REVISION', 'requiere_reembolso', false);
      end if;
      update public.pago set estado = 'PENDIENTE', procesado_at = null, updated_at = now() where id = p_pago_id;
      insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_antes, payload_despues)
      values ('pago', p_pago_id, 'PAGO_REABIERTO_POR_APROBACION', 'SISTEMA', v_pago.negocio_id,
              jsonb_build_object('estado', 'RECHAZADO', 'id_transaccion', v_pago.id_transaccion_pasarela),
              jsonb_build_object('id_transaccion_aprobada', v_tx));
    end if;
  end if;

  return public._aplicar_evento_pago_base(p_pago_id, p_id_transaccion, p_estado, p_payload);
end $$;
revoke all on function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) from public, anon, authenticated;
grant execute on function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) to service_role;

-- ── 5. Concepto inequívoco y fotografía del precio al crear el cobro ─────────────────────────────────
create or replace function public.trg_pago_concepto_y_foto()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_pais text; v_plan text; v_lista numeric; v_pct numeric; v_ciclo text;
begin
  if new.tipo::text not in ('SUSCRIPCION', 'PAQUETE_CREDITOS_IA', 'PAQUETE_CONVERSACIONES_WHATSAPP') or new.reserva_id is not null then
    return new;
  end if;
  new.metadata := coalesce(new.metadata, '{}'::jsonb);
  if new.tipo = 'SUSCRIPCION' and not (new.metadata ? 'concepto') and new.metadata ? 'plan_codigo_nuevo' then
    new.metadata := new.metadata || jsonb_build_object('concepto', 'UPGRADE');
  end if;
  -- La foto nunca bloquea un cobro.
  begin
    if new.tipo = 'SUSCRIPCION' and new.metadata->>'concepto' in ('PLAN', 'UPGRADE') then
      v_plan := new.metadata->>'plan_codigo_nuevo';
      select coalesce(s.pais_codigo, 'CO'), coalesce(new.metadata->>'ciclo', s.ciclo, 'MENSUAL') into v_pais, v_ciclo
        from public.suscripcion s where s.negocio_id = new.negocio_id;
      select pp.precio_mensual into v_lista from public.plan_precio pp where pp.plan_codigo::text = v_plan and pp.pais_codigo = coalesce(v_pais, 'CO');
      select f.descuento_pct into v_pct from public.suscripcion_fundador f where f.negocio_id = new.negocio_id and f.estado = 'ACTIVO';
      new.metadata := new.metadata || jsonb_build_object('foto', jsonb_build_object(
        'pais', coalesce(v_pais, 'CO'), 'plan', v_plan, 'ciclo', coalesce(v_ciclo, 'MENSUAL'),
        'precio_lista_mensual', v_lista, 'descuento_fundador_pct', case when coalesce(v_ciclo, 'MENSUAL') = 'ANUAL' then 0 else coalesce(v_pct, 0) end,
        'cobrado', new.monto, 'creado_at', now()));
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.trg_pago_concepto_y_foto() from public, anon, authenticated;
-- Se ejecuta después de trg_pago_cuenta_cobro (orden alfabético), que fija cuenta_cobro.
drop trigger if exists trg_pago_foto on public.pago;
create trigger trg_pago_foto before insert on public.pago for each row execute function public.trg_pago_concepto_y_foto();

-- ── 6. Prorrata de mejora: precio del país, descuento vigente y ciclo real ───────────────────────────
-- Antes: usaba plan.precio_mensual (no plan_precio ni fundador) y topaba en 30 días aun con ciclo anual.
create or replace function public.solicitar_upgrade_plan(p_negocio_id uuid, p_plan_codigo_nuevo public.plan_codigo)
returns public.pago language plpgsql security definer set search_path = public as $$
declare
  v_negocio public.negocio; v_s public.suscripcion; v_ciclo text; v_dias_ciclo int; v_dias numeric;
  v_actual numeric; v_nuevo numeric; v_monto numeric; v_pago public.pago;
begin
  select * into v_negocio from public.negocio where id = p_negocio_id;
  if not found or not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if v_negocio.estado <> 'ACTIVO' then raise exception 'NEGOCIO_NO_ACTIVO'; end if;

  select * into v_s from public.suscripcion where negocio_id = p_negocio_id for update;
  if not found or v_s.estado <> 'ACTIVA' then raise exception 'SUSCRIPCION_NO_ACTIVA'; end if;
  if p_plan_codigo_nuevo = 'SIGNATURE' then raise exception 'SIGNATURE_REQUIERE_COTIZACION'; end if;
  if p_plan_codigo_nuevo = v_s.plan_codigo then raise exception 'YA_ESTA_EN_ESE_PLAN'; end if;
  if exists (select 1 from public.pago where negocio_id = p_negocio_id and tipo = 'SUSCRIPCION' and estado = 'PENDIENTE'
               and coalesce(metadata->>'concepto', '') not in ('STAFF_EXTRA', 'MI_MARCA', 'SEDE_EXTRA', 'ADS_RECARGA')) then
    raise exception 'UPGRADE_YA_EN_PROCESO';
  end if;

  v_ciclo := coalesce(v_s.ciclo, 'MENSUAL');
  v_dias_ciclo := case when v_ciclo = 'ANUAL' then 365 else 30 end;
  v_actual := public._precio_plan_ciclo(p_negocio_id, v_s.plan_codigo, v_ciclo);
  v_nuevo := public._precio_plan_ciclo(p_negocio_id, p_plan_codigo_nuevo, v_ciclo);
  if v_nuevo <= v_actual then raise exception 'NO_ES_UPGRADE'; end if;

  v_dias := greatest(0, least(v_dias_ciclo, ceil(extract(epoch from (v_s.fecha_proximo_cobro - now())) / 86400.0)));
  v_monto := round((v_nuevo - v_actual) * v_dias / v_dias_ciclo);
  if v_monto <= 0 then raise exception 'MONTO_INVALIDO'; end if;

  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata)
  values (p_negocio_id, 'SUSCRIPCION', v_monto, 'PENDIENTE', 'MERCADOPAGO',
          jsonb_build_object('concepto', 'UPGRADE', 'plan_codigo_nuevo', p_plan_codigo_nuevo, 'plan_codigo_actual', v_s.plan_codigo,
                             'ciclo', v_ciclo, 'dias_restantes', v_dias, 'dias_ciclo', v_dias_ciclo,
                             'precio_ciclo_actual', v_actual, 'precio_ciclo_nuevo', v_nuevo,
                             'periodo_hasta', v_s.fecha_proximo_cobro))
  returning * into v_pago;

  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id, payload_antes, payload_despues)
  values ('suscripcion', v_s.id, 'UPGRADE_SOLICITADO', 'BARBERIA', auth.uid(), p_negocio_id,
          jsonb_build_object('plan_codigo', v_s.plan_codigo),
          jsonb_build_object('plan_codigo_destino', p_plan_codigo_nuevo, 'monto_prorrateado', v_monto, 'pago_id', v_pago.id, 'ciclo', v_ciclo));
  return v_pago;
end $$;
revoke all on function public.solicitar_upgrade_plan(uuid, public.plan_codigo) from public, anon, authenticated;
grant execute on function public.solicitar_upgrade_plan(uuid, public.plan_codigo) to authenticated;

-- ── 7. El periodo del plan no se vuelve a sumar al cerrar una disputa ───────────────────────────────
drop trigger if exists trg_pago_plan_activar on public.pago;
create trigger trg_pago_plan_activar after update of estado on public.pago
  for each row when (new.tipo = 'SUSCRIPCION' and new.estado = 'APROBADO' and old.estado is distinct from 'APROBADO'
                     and old.estado is distinct from 'EN_DISPUTA' and new.metadata->>'concepto' = 'PLAN')
  execute function public.trg_pago_plan_activar();

commit;
