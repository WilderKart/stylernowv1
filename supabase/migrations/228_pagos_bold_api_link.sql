-- 228 — Pagos de suscripción con Bold (API Link de Pagos), como segundo proveedor junto a Mercado Pago.
--
-- Alcance: SOLO cobros de PLAN de StylerNow (ingresos de TAWILSTACK SAS). Nunca dinero de clientes de barberías.
-- Mercado Pago NO se toca: `solicitar_pago_plan` y todo su flujo siguen idénticos. Este archivo añade:
--   1. `pago_bold`: un enlace de Bold por cobro, con el ambiente (`is_sandbox`) verificado contra la API de Bold.
--   2. Bandera `pagos_bold` (feature_flag, global): permite apagar Bold sin desplegar.
--   3. `bold_solicitar_pago_plan`: crea el cobro (monto desde la base, nunca del navegador) con pasarela 'BOLD'.
--   4. `bold_registrar_enlace` / `bold_actualizar_enlace`: solo service_role; fijan el entorno del cobro (inmutable).
--   5. `bold_aplicar_evento`: aplica el resultado con las mismas garantías que Mercado Pago (aplicar_evento_pago) y
--      impide que un pago SIMULADO active a un negocio con cobros reales.
--   6. `aplicar_evento_pago`: ÚNICO cambio en una función compartida: el intento se guarda con el proveedor del cobro
--      (antes siempre 'MERCADOPAGO'). Para cobros de Mercado Pago el comportamiento es idéntico.
--   7. `pagos_plataforma_admin_listar`: consola SuperSU con proveedor, ambiente y estado.
-- Pruebas y simulaciones: `entorno = 'SANDBOX'` (ya existe y es inmutable, migración 129); los reportes y la cola fiscal ya
-- separan SANDBOX de PRODUCCION. La clasificación fiscal (`_fiscal_concepto`) NO incluye 'BOLD': un cobro de Bold queda
-- registrado en auditoría como FISCAL_NO_CLASIFICADO y no genera factura hasta que el contador lo decida (migración futura).
--
-- Zero Trust: SECURITY DEFINER con search_path fijo; escritura solo service_role; lectura del dueño solo de lo suyo (RLS).
-- Reversión: 228_pagos_bold_api_link_REVERSION.sql.txt

begin;
set local lock_timeout = '5s';

-- ── 1. Enlaces de Bold ───────────────────────────────────────────────────────────────────────────
create table if not exists public.pago_bold (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null unique references public.pago(id),
  negocio_id uuid not null references public.negocio(id),
  payment_link text not null unique check (payment_link ~ '^[A-Za-z0-9_-]{4,80}$'),
  checkout_url text not null check (checkout_url ~ '^https://checkout\.bold\.co/[A-Za-z0-9_/-]+$'),
  referencia text not null unique check (referencia ~ '^[A-Za-z0-9_-]{1,60}$'),
  monto numeric(12,2) not null check (monto > 0),
  moneda text not null default 'COP' check (moneda = 'COP'),
  -- Verificado contra GET /online/link/v1/{link} al crear el enlace; nunca viene del navegador.
  is_sandbox boolean not null,
  estado_enlace text not null default 'ACTIVE'
    check (estado_enlace in ('ACTIVE', 'PROCESSING', 'PAID', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  medio_pago text,
  transaction_id text,
  merchant_id text,
  expira_at timestamptz,
  ultima_consulta_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pago_bold_negocio_idx on public.pago_bold (negocio_id, created_at desc);
create index if not exists pago_bold_tx_idx on public.pago_bold (transaction_id) where transaction_id is not null;

-- Identidad del enlace inmutable: nadie puede reasignar un enlace a otro cobro, negocio, monto o ambiente.
create or replace function public.trg_pago_bold_inmutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.pago_id is distinct from old.pago_id or new.negocio_id is distinct from old.negocio_id
     or new.payment_link is distinct from old.payment_link or new.referencia is distinct from old.referencia
     or new.monto is distinct from old.monto or new.is_sandbox is distinct from old.is_sandbox
     or new.checkout_url is distinct from old.checkout_url or new.created_at is distinct from old.created_at then
    raise exception 'PAGO_BOLD_CAMPO_INMUTABLE';
  end if;
  if old.transaction_id is not null and new.transaction_id is distinct from old.transaction_id then
    raise exception 'PAGO_BOLD_TRANSACCION_INMUTABLE';
  end if;
  return new;
end $$;
revoke all on function public.trg_pago_bold_inmutable() from public, anon, authenticated;
drop trigger if exists trg_pago_bold_inmutable on public.pago_bold;
create trigger trg_pago_bold_inmutable before update on public.pago_bold
  for each row execute function public.trg_pago_bold_inmutable();

alter table public.pago_bold enable row level security;
revoke all on table public.pago_bold from public, anon, authenticated;
grant select on table public.pago_bold to authenticated;
grant all on table public.pago_bold to service_role;
drop policy if exists pago_bold_select on public.pago_bold;
create policy pago_bold_select on public.pago_bold for select to authenticated
  using (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false));

-- ── 2. Bandera de operación (apagar Bold sin desplegar) ──────────────────────────────────────────
insert into public.feature_flag (clave, alcance, activo)
values ('pagos_bold', 'GLOBAL', true)
on conflict (clave) do nothing;

create or replace function public.bold_habilitado() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select f.activo from public.feature_flag f where f.clave = 'pagos_bold' and f.alcance = 'GLOBAL' limit 1), false)
$$;
revoke all on function public.bold_habilitado() from public, anon;
grant execute on function public.bold_habilitado() to authenticated, service_role;

-- ── 3. Cobro de plan con Bold ────────────────────────────────────────────────────────────────────
-- Mismas reglas de negocio que solicitar_pago_plan (133); la diferencia es la pasarela. Si una de esas reglas cambia allí,
-- debe cambiar aquí: la prueba tests/sql/pagos_bold_228.sql compara los códigos de error de ambas.
create or replace function public.bold_solicitar_pago_plan(p_negocio_id uuid, p_plan_codigo public.plan_codigo default null, p_ciclo text default null)
returns public.pago language plpgsql security definer set search_path = public as $$
declare
  v_negocio public.negocio; v_s public.suscripcion; v_plan public.plan_codigo; v_ciclo text; v_pais text;
  v_monto numeric; v_pago public.pago;
begin
  if not public.bold_habilitado() then raise exception 'BOLD_NO_DISPONIBLE'; end if;
  select * into v_negocio from public.negocio where id = p_negocio_id;
  if not found or not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if v_negocio.estado <> 'ACTIVO' then raise exception 'NEGOCIO_NO_ACTIVO'; end if;
  select * into v_s from public.suscripcion where negocio_id = p_negocio_id for update;
  if not found then raise exception 'SUSCRIPCION_NO_ENCONTRADA'; end if;
  if v_s.estado = 'CANCELADA' then raise exception 'SUSCRIPCION_CANCELADA'; end if;
  if v_s.estado = 'SUSPENDIDA' and coalesce(v_s.suspendido_causa, 'IMPAGO') <> 'IMPAGO' then raise exception 'SUSPENDIDA_POR_INFRACCION'; end if;
  if v_s.activacion_manual then raise exception 'ACTIVACION_MANUAL_VIGENTE'; end if;
  if v_s.estado = 'ACTIVA' and v_s.fecha_proximo_cobro is not null and v_s.fecha_proximo_cobro > now() + interval '7 days' then
    raise exception 'AUN_NO_TOCA_RENOVAR';
  end if;
  v_plan := coalesce(p_plan_codigo, v_s.plan_codigo);
  if v_plan is null then raise exception 'PLAN_REQUERIDO'; end if;
  v_ciclo := coalesce(p_ciclo, v_s.ciclo, 'MENSUAL');
  if v_ciclo not in ('MENSUAL', 'ANUAL') then raise exception 'CICLO_INVALIDO'; end if;
  -- Bold cobra en pesos colombianos.
  v_pais := coalesce(v_s.pais_codigo, 'CO');
  if v_pais <> 'CO' then raise exception 'PAIS_SIN_PASARELA'; end if;

  -- Un cobro de plan abierto: solo se reanuda si es de Bold y es el mismo; nunca conviven dos proveedores sobre la misma obligación.
  select * into v_pago from public.pago
   where negocio_id = p_negocio_id and tipo = 'SUSCRIPCION' and estado = 'PENDIENTE'
     and coalesce(metadata->>'concepto', '') not in ('STAFF_EXTRA', 'MI_MARCA', 'SEDE_EXTRA', 'ADS_RECARGA')
   order by created_at desc limit 1;
  if found then
    if v_pago.pasarela <> 'BOLD' then raise exception 'PAGO_EN_PROCESO_OTRO_PROVEEDOR'; end if;
    if v_pago.metadata->>'concepto' = 'PLAN' and v_pago.metadata->>'plan_codigo_nuevo' = v_plan::text
       and v_pago.metadata->>'ciclo' = v_ciclo and v_pago.created_at > now() - interval '2 hours' then
      return v_pago;
    end if;
    raise exception 'PAGO_SUSCRIPCION_EN_PROCESO';
  end if;

  v_monto := public._precio_plan_ciclo(p_negocio_id, v_plan, v_ciclo);
  if v_monto is null or v_monto <= 0 then raise exception 'MONTO_INVALIDO'; end if;

  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata)
  values (p_negocio_id, 'SUSCRIPCION', v_monto, 'PENDIENTE', 'BOLD',
          jsonb_build_object('concepto', 'PLAN', 'plan_codigo_nuevo', v_plan, 'plan_codigo_actual', v_s.plan_codigo,
                             'ciclo', v_ciclo, 'estado_previo', v_s.estado, 'proveedor', 'BOLD'))
  returning * into v_pago;

  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id, payload_despues)
  values ('suscripcion', v_s.id, 'PAGO_PLAN_SOLICITADO', 'BARBERIA', auth.uid(), p_negocio_id,
          jsonb_build_object('pago_id', v_pago.id, 'plan_codigo', v_plan, 'ciclo', v_ciclo, 'monto', v_monto, 'proveedor', 'BOLD'));
  return v_pago;
end $$;
revoke all on function public.bold_solicitar_pago_plan(uuid, public.plan_codigo, text) from public, anon, authenticated;
grant execute on function public.bold_solicitar_pago_plan(uuid, public.plan_codigo, text) to authenticated, service_role;

-- ── 4. Registro del enlace y del ambiente (solo servidor) ────────────────────────────────────────
create or replace function public.bold_registrar_enlace(
  p_pago_id uuid, p_payment_link text, p_checkout_url text, p_referencia text, p_is_sandbox boolean,
  p_estado_enlace text, p_expira_at timestamptz)
returns public.pago_bold language plpgsql security definer set search_path = public as $$
declare v_pago public.pago; v_pb public.pago_bold;
begin
  if p_is_sandbox is null then raise exception 'AMBIENTE_NO_VERIFICADO'; end if;
  select * into v_pago from public.pago where id = p_pago_id for update;
  if not found or v_pago.pasarela <> 'BOLD' or v_pago.tipo <> 'SUSCRIPCION' or v_pago.metadata->>'concepto' <> 'PLAN' then
    raise exception 'PAGO_NO_ES_DE_BOLD';
  end if;
  if v_pago.estado <> 'PENDIENTE' then raise exception 'PAGO_YA_PROCESADO'; end if;
  select * into v_pb from public.pago_bold where pago_id = p_pago_id;
  if found then
    if v_pb.payment_link = p_payment_link then return v_pb; end if;
    raise exception 'PAGO_YA_TIENE_ENLACE';
  end if;
  insert into public.pago_bold (pago_id, negocio_id, payment_link, checkout_url, referencia, monto, is_sandbox, estado_enlace, expira_at, ultima_consulta_at)
  values (p_pago_id, v_pago.negocio_id, p_payment_link, p_checkout_url, p_referencia, v_pago.monto, p_is_sandbox,
          coalesce(p_estado_enlace, 'ACTIVE'), p_expira_at, now())
  returning * into v_pb;
  -- El entorno del cobro queda fijado para siempre (trigger de la 129). Un cobro simulado nunca se vuelve real.
  update public.pago set entorno = case when p_is_sandbox then 'SANDBOX' else 'PRODUCCION' end,
         id_preferencia_pasarela = p_payment_link, updated_at = now()
   where id = p_pago_id and (entorno is null);
  if not found and (select entorno from public.pago where id = p_pago_id) is distinct from (case when p_is_sandbox then 'SANDBOX' else 'PRODUCCION' end) then
    raise exception 'ENTORNO_INCONSISTENTE';
  end if;
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
  values ('pago', p_pago_id, 'BOLD_ENLACE_CREADO', 'SISTEMA', v_pago.negocio_id,
          jsonb_build_object('payment_link', p_payment_link, 'referencia', p_referencia, 'is_sandbox', p_is_sandbox, 'monto', v_pago.monto));
  return v_pb;
end $$;
revoke all on function public.bold_registrar_enlace(uuid, text, text, text, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.bold_registrar_enlace(uuid, text, text, text, boolean, text, timestamptz) to service_role;

create or replace function public.bold_actualizar_enlace(
  p_pago_id uuid, p_estado_enlace text, p_medio_pago text default null, p_transaction_id text default null, p_merchant_id text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.pago_bold set
    estado_enlace = case when estado_enlace = 'PAID' then 'PAID' else p_estado_enlace end,
    medio_pago = coalesce(left(p_medio_pago, 40), medio_pago),
    transaction_id = coalesce(transaction_id, left(nullif(btrim(coalesce(p_transaction_id, '')), ''), 80)),
    merchant_id = coalesce(merchant_id, left(nullif(btrim(coalesce(p_merchant_id, '')), ''), 80)),
    ultima_consulta_at = now(), updated_at = now()
  where pago_id = p_pago_id;
end $$;
revoke all on function public.bold_actualizar_enlace(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.bold_actualizar_enlace(uuid, text, text, text, text) to service_role;

-- ── 5. Aplicar un resultado verificado ───────────────────────────────────────────────────────────
-- Un pago SIMULADO nunca activa a un negocio que ya pagó de verdad: se deja en revisión.
create or replace function public.bold_aplicar_evento(p_pago_id uuid, p_id_transaccion text, p_estado public.pago_estado, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pb public.pago_bold; v_pago public.pago;
begin
  select * into v_pb from public.pago_bold where pago_id = p_pago_id;
  select * into v_pago from public.pago where id = p_pago_id;
  if not found or v_pb.id is null or v_pago.pasarela <> 'BOLD' then
    return jsonb_build_object('procesado', false, 'motivo', 'PAGO_NO_ES_DE_BOLD', 'requiere_reembolso', false);
  end if;
  if p_estado = 'APROBADO' and v_pb.is_sandbox and exists (
       select 1 from public.pago x where x.negocio_id = v_pago.negocio_id and x.tipo = 'SUSCRIPCION'
          and x.estado in ('APROBADO', 'REEMBOLSADO_PARCIAL') and x.entorno = 'PRODUCCION') then
    perform public.pago_revision_abrir(p_pago_id, 'ENTORNO_NO_COINCIDE', coalesce(p_id_transaccion, ''),
      jsonb_build_object('motivo', 'SIMULADO_EN_NEGOCIO_CON_COBROS_REALES'));
    insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
    values ('pago', p_pago_id, 'BOLD_SIMULADO_NEGOCIO_REAL', 'SISTEMA', v_pago.negocio_id, jsonb_build_object('id_transaccion', p_id_transaccion));
    return jsonb_build_object('procesado', false, 'motivo', 'SIMULADO_EN_NEGOCIO_CON_COBROS_REALES', 'requiere_reembolso', false);
  end if;
  return public.aplicar_evento_pago(p_pago_id, p_id_transaccion, p_estado, p_payload);
end $$;
revoke all on function public.bold_aplicar_evento(uuid, text, public.pago_estado, jsonb) from public, anon, authenticated;
grant execute on function public.bold_aplicar_evento(uuid, text, public.pago_estado, jsonb) to service_role;

-- Comercio de Bold que cobra para StylerNow en cada ambiente: el de la primera transacción aprobada de ese ambiente.
-- Una transacción posterior con otro comercio no se aplica sola (queda en revisión). No hay variable de entorno para esto.
create or replace function public.bold_comercio_conocido(p_is_sandbox boolean)
returns text language sql stable security definer set search_path = public as $$
  select b.merchant_id from public.pago_bold b join public.pago p on p.id = b.pago_id
   where b.is_sandbox = p_is_sandbox and b.merchant_id is not null and p.estado in ('APROBADO', 'REEMBOLSADO_PARCIAL', 'REEMBOLSADO')
   order by p.procesado_at nulls last, b.created_at limit 1
$$;
revoke all on function public.bold_comercio_conocido(boolean) from public, anon, authenticated;
grant execute on function public.bold_comercio_conocido(boolean) to service_role;

-- Cobros de Bold por conciliar (el webhook puede no llegar: en pruebas Bold no lo envía solo) y huérfanos sin enlace.
create or replace function public.bold_pendientes_conciliar(p_limite int default 30)
returns table (pago_id uuid) language sql stable security definer set search_path = public as $$
  select b.pago_id from public.pago_bold b join public.pago p on p.id = b.pago_id
   where p.pasarela = 'BOLD' and p.estado in ('PENDIENTE', 'RECHAZADO') and p.created_at > now() - interval '7 days'
   order by b.ultima_consulta_at nulls first limit least(greatest(coalesce(p_limite, 30), 1), 100)
$$;
revoke all on function public.bold_pendientes_conciliar(int) from public, anon, authenticated;
grant execute on function public.bold_pendientes_conciliar(int) to service_role;

create or replace function public.bold_cerrar_sin_enlace(p_minutos int default 30)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  with c as (
    update public.pago p set estado = 'RECHAZADO', procesado_at = coalesce(procesado_at, now()), updated_at = now(),
           metadata = metadata || jsonb_build_object('cerrado_por', 'BOLD_SIN_ENLACE')
     where p.pasarela = 'BOLD' and p.estado = 'PENDIENTE' and p.created_at < now() - make_interval(mins => greatest(coalesce(p_minutos, 30), 5))
       and not exists (select 1 from public.pago_bold b where b.pago_id = p.id)
     returning p.id)
  select count(*) into v_n from c;
  return v_n;
end $$;
revoke all on function public.bold_cerrar_sin_enlace(int) from public, anon, authenticated;
grant execute on function public.bold_cerrar_sin_enlace(int) to service_role;

-- ── 6. aplicar_evento_pago: el intento se guarda con el proveedor del cobro ──────────────────────
create or replace function public._pago_proveedor(p public.pago) returns text
language sql immutable set search_path = public as $$
  select case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end
$$;
revoke all on function public._pago_proveedor(public.pago) from public, anon, authenticated;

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
    insert into public.pago_intento (pago_id, proveedor, id_transaccion, estado, monto, live_mode, detalle)
    values (p_pago_id, public._pago_proveedor(v_pago), v_tx, p_estado, v_monto, v_live,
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

-- ── 7. Consola: cobros de plan de todos los proveedores ──────────────────────────────────────────
create or replace function public.pagos_plataforma_admin_listar(
  p_proveedor text default null, p_estado text default null, p_ambiente text default null,
  p_limite int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_lim int := least(greatest(coalesce(p_limite, 50), 1), 200); v_off int := greatest(coalesce(p_offset, 0), 0); v_res jsonb; v_total int;
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_proveedor is not null and p_proveedor not in ('BOLD', 'MERCADOPAGO') then raise exception 'FILTRO_INVALIDO'; end if;
  if p_ambiente is not null and p_ambiente not in ('PRUEBA', 'PRODUCCION') then raise exception 'FILTRO_INVALIDO'; end if;
  with f as (
    select p.*, b.payment_link, b.referencia, b.estado_enlace, b.medio_pago, b.transaction_id as bold_tx, b.is_sandbox as bold_sandbox,
           case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end as proveedor_norm
      from public.pago p left join public.pago_bold b on b.pago_id = p.id
     where p.tipo = 'SUSCRIPCION' and coalesce(p.metadata->>'concepto', '') in ('PLAN', 'UPGRADE')
       and (p_proveedor is null or (case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end) = p_proveedor)
       and (p_estado is null or p.estado::text = p_estado)
       and (p_ambiente is null or (p_ambiente = 'PRUEBA' and p.entorno = 'SANDBOX') or (p_ambiente = 'PRODUCCION' and p.entorno = 'PRODUCCION'))
  )
  select count(*) into v_total from f;
  with f as (
    select p.*, b.payment_link, b.referencia, b.estado_enlace, b.medio_pago, b.transaction_id as bold_tx,
           case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end as proveedor_norm
      from public.pago p left join public.pago_bold b on b.pago_id = p.id
     where p.tipo = 'SUSCRIPCION' and coalesce(p.metadata->>'concepto', '') in ('PLAN', 'UPGRADE')
       and (p_proveedor is null or (case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end) = p_proveedor)
       and (p_estado is null or p.estado::text = p_estado)
       and (p_ambiente is null or (p_ambiente = 'PRUEBA' and p.entorno = 'SANDBOX') or (p_ambiente = 'PRODUCCION' and p.entorno = 'PRODUCCION'))
     order by p.created_at desc limit v_lim offset v_off
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'pago_id', f.id, 'proveedor', f.proveedor_norm, 'negocio_id', f.negocio_id,
      'negocio', (select n.nombre from public.negocio n where n.id = f.negocio_id),
      'plan', f.metadata->>'plan_codigo_nuevo', 'ciclo', f.metadata->>'ciclo', 'concepto', f.metadata->>'concepto',
      'monto', f.monto, 'estado', f.estado, 'ambiente', case f.entorno when 'SANDBOX' then 'PRUEBA' when 'PRODUCCION' then 'PRODUCCION' else null end,
      'id_transaccion', f.id_transaccion_pasarela, 'referencia', f.referencia, 'enlace', f.payment_link,
      'estado_enlace', f.estado_enlace, 'medio', coalesce(f.medio_pago, f.payload_pasarela->>'payment_type_id'),
      'creado_at', f.created_at, 'confirmado_at', f.procesado_at) order by f.created_at desc), '[]'::jsonb)
    into v_res from f;
  return jsonb_build_object('total', v_total, 'filas', v_res);
end $$;
revoke all on function public.pagos_plataforma_admin_listar(text, text, text, int, int) from public, anon;
grant execute on function public.pagos_plataforma_admin_listar(text, text, text, int, int) to authenticated, service_role;

-- ── 8. Libro financiero: un cobro de Bold en PRUEBA nunca cuenta como ingreso real ───────────────
-- El libro no distingue ambientes. Para no tocar la lógica de Mercado Pago, solo los movimientos de cobros BOLD
-- con entorno SANDBOX se registran como INFORMATIVO (no suman ingreso) y quedan marcados como prueba.
create or replace function public.trg_libro_bold_prueba() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pago_id is not null and exists (
       select 1 from public.pago p where p.id = new.pago_id and upper(coalesce(p.pasarela, '')) = 'BOLD' and p.entorno = 'SANDBOX') then
    new.sentido := 'INFORMATIVO';
    new.estado := 'INFORMATIVO';
    new.detalle := coalesce(new.detalle, '{}'::jsonb) || jsonb_build_object('prueba', true, 'entorno', 'SANDBOX');
  end if;
  return new;
end $$;
revoke all on function public.trg_libro_bold_prueba() from public, anon, authenticated;
drop trigger if exists trg_libro_bold_prueba on public.libro_movimiento;
create trigger trg_libro_bold_prueba before insert on public.libro_movimiento
  for each row execute function public.trg_libro_bold_prueba();

commit;
