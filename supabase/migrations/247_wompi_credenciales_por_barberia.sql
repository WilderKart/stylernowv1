-- 247 · Wompi con credenciales propias de cada barbería (BYOK), comisión 0 %.
--
-- Qué hace:
--   1. `wompi_credencial`: una fila por negocio con la llave pública y los TRES secretos (privada, integridad, eventos) CIFRADOS por la
--      aplicación (AES-256-GCM, formato v1.iv.tag.datos). La base nunca ve un secreto en claro y ningún rol de la API puede leer la tabla.
--   2. `wompi_intento`: un intento de cobro por referencia única y determinista (`SN-<pago>-<n>`). El webhook y el retorno identifican el pago
--      por AQUÍ, nunca por datos que mande el navegador.
--   3. RPCs del dueño (guardar, activar, borrar, leer estado SIN secretos) y del servidor (marcar verificada, registrar intento).
--      Cambiar cualquier credencial desactiva el cobro hasta volver a probar la conexión.
--   4. `negocio_cobra_con_wompi`, `negocio_proveedor_en_linea` y `negocio_cobra_en_linea` (ahora también Wompi).
--   5. Guardas en `pago`: Wompi solo para cobros de BARBERÍA (nunca dinero de TAWILSTACK, que va por Bold) y solo si la barbería tiene su
--      cuenta activa y verificada. `crear_pago_sena` elige Wompi cuando la barbería lo tiene activo (Mercado Pago sigue funcionando).
-- Reversión: 247_wompi_credenciales_por_barberia_REVERSION.sql.txt

-- ═══ 1. Credenciales ═══
create table if not exists public.wompi_credencial (
  negocio_id uuid primary key references public.negocio(id),
  public_key text not null check (public_key ~ '^pub_(test|prod)_[A-Za-z0-9]+$'),
  private_key_enc text not null check (private_key_enc like 'v1.%'),
  integrity_secret_enc text not null check (integrity_secret_enc like 'v1.%'),
  events_secret_enc text not null check (events_secret_enc like 'v1.%'),
  entorno text not null check (entorno in ('SANDBOX', 'PRODUCCION')),
  activa boolean not null default false,
  verificada_at timestamptz,
  eventos_verificados_at timestamptz,
  ultimo_error text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- No se puede estar activa sin haber probado la conexión.
  constraint wompi_activa_exige_verificacion check (not activa or verificada_at is not null),
  constraint wompi_entorno_coincide_llave check (
    (entorno = 'SANDBOX' and public_key like 'pub\_test\_%') or (entorno = 'PRODUCCION' and public_key like 'pub\_prod\_%'))
);
alter table public.wompi_credencial enable row level security;
revoke all on public.wompi_credencial from public, anon, authenticated;
grant select on public.wompi_credencial to service_role;   -- lectura para descifrar en el servidor; nadie más la lee

create table if not exists public.wompi_intento (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references public.pago(id),
  negocio_id uuid not null references public.negocio(id),
  n integer not null,
  referencia text not null unique,
  transaccion_id text,
  estado text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pago_id, n)
);
create index if not exists wompi_intento_pago on public.wompi_intento (pago_id);
alter table public.wompi_intento enable row level security;
revoke all on public.wompi_intento from public, anon, authenticated;
grant select on public.wompi_intento to service_role;

-- ═══ 2. RPC del dueño (autorización en la base, con auth.uid()) ═══
create or replace function public.wompi_credenciales_guardar(
  p_negocio_id uuid, p_public_key text, p_private_enc text, p_integrity_enc text, p_events_enc text)
returns void language plpgsql security definer set search_path = public as $$
declare v_entorno text;
begin
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_public_key !~ '^pub_(test|prod)_[A-Za-z0-9]+$' then raise exception 'LLAVE_PUBLICA_INVALIDA'; end if;
  if coalesce(p_private_enc, '') not like 'v1.%' or coalesce(p_integrity_enc, '') not like 'v1.%' or coalesce(p_events_enc, '') not like 'v1.%' then
    raise exception 'SECRETOS_SIN_CIFRAR';
  end if;
  v_entorno := case when p_public_key like 'pub\_test\_%' then 'SANDBOX' else 'PRODUCCION' end;
  insert into public.wompi_credencial (negocio_id, public_key, private_key_enc, integrity_secret_enc, events_secret_enc, entorno, updated_by)
  values (p_negocio_id, p_public_key, p_private_enc, p_integrity_enc, p_events_enc, v_entorno, auth.uid())
  on conflict (negocio_id) do update
    set public_key = excluded.public_key, private_key_enc = excluded.private_key_enc, integrity_secret_enc = excluded.integrity_secret_enc,
        events_secret_enc = excluded.events_secret_enc, entorno = excluded.entorno, updated_by = auth.uid(), updated_at = now(),
        -- Cualquier cambio exige volver a probar la conexión y a activarla.
        activa = false, verificada_at = null, eventos_verificados_at = null, ultimo_error = null;
end $$;

create or replace function public.wompi_credenciales_estado(p_negocio_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.wompi_credencial;
begin
  if not (coalesce(public.is_barberia_de(p_negocio_id), false) or coalesce(public.is_supersu(), false)) then raise exception 'NO_AUTORIZADO'; end if;
  select * into c from public.wompi_credencial where negocio_id = p_negocio_id;
  if not found then return jsonb_build_object('estado', 'NO_CONFIGURADO'); end if;
  -- Nunca se devuelve un secreto: de la llave pública solo la cola, para reconocerla.
  return jsonb_build_object('estado', case when c.activa then 'ACTIVA' when c.verificada_at is not null then 'VERIFICADA' else 'GUARDADA' end,
    'entorno', c.entorno, 'llave_publica', left(c.public_key, 9) || '…' || right(c.public_key, 4),
    'verificada_at', c.verificada_at, 'eventos_verificados_at', c.eventos_verificados_at, 'ultimo_error', c.ultimo_error, 'activa', c.activa);
end $$;

create or replace function public.wompi_credenciales_activar(p_negocio_id uuid, p_activa boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_activa and not exists (select 1 from public.wompi_credencial where negocio_id = p_negocio_id and verificada_at is not null) then
    raise exception 'CONEXION_NO_VERIFICADA';
  end if;
  update public.wompi_credencial set activa = p_activa, updated_by = auth.uid(), updated_at = now() where negocio_id = p_negocio_id;
  if not found then raise exception 'WOMPI_NO_CONFIGURADO'; end if;
end $$;

create or replace function public.wompi_credenciales_borrar(p_negocio_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  delete from public.wompi_credencial where negocio_id = p_negocio_id;
end $$;

-- ═══ 3. RPC solo del servidor ═══
create or replace function public.wompi_marcar_verificada(p_negocio_id uuid, p_ok boolean, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.wompi_credencial
     set verificada_at = case when p_ok then now() else null end,
         activa = case when p_ok then activa else false end,
         ultimo_error = case when p_ok then null else left(p_error, 300) end, updated_at = now()
   where negocio_id = p_negocio_id;
end $$;

create or replace function public.wompi_marcar_eventos_verificados(p_negocio_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.wompi_credencial set eventos_verificados_at = coalesce(eventos_verificados_at, now()) where negocio_id = p_negocio_id;
end $$;

-- Reserva la siguiente referencia del pago. Idempotente por (pago, n): dos llamadas simultáneas nunca repiten referencia.
create or replace function public.wompi_registrar_intento(p_pago_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_pago public.pago; v_n integer; v_ref text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  perform pg_advisory_xact_lock(hashtextextended('wompi:' || p_pago_id::text, 0));
  select * into v_pago from public.pago where id = p_pago_id;
  if not found or v_pago.pasarela <> 'WOMPI' or v_pago.estado <> 'PENDIENTE' then raise exception 'PAGO_NO_COBRABLE_CON_WOMPI'; end if;
  select coalesce(max(n), 0) + 1 into v_n from public.wompi_intento where pago_id = p_pago_id;
  v_ref := 'SN-' || replace(p_pago_id::text, '-', '') || '-' || v_n;
  insert into public.wompi_intento (pago_id, negocio_id, n, referencia) values (p_pago_id, v_pago.negocio_id, v_n, v_ref);
  return v_ref;
end $$;

create or replace function public.wompi_intento_actualizar(p_referencia text, p_transaccion_id text, p_estado text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.wompi_intento set transaccion_id = coalesce(p_transaccion_id, transaccion_id), estado = p_estado, updated_at = now()
   where referencia = p_referencia;
end $$;

-- ═══ 4. ¿Puede cobrar en línea? ═══
create or replace function public.negocio_cobra_con_wompi(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wompi_credencial where negocio_id = p_negocio_id and activa and verificada_at is not null);
$$;

-- Wompi es la opción principal; Mercado Pago sigue disponible mientras no se retire.
create or replace function public.negocio_proveedor_en_linea(p_negocio_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when public.negocio_cobra_con_wompi(p_negocio_id) then 'WOMPI'
              when public.negocio_cobra_con_mercadopago(p_negocio_id) then 'MERCADOPAGO' end;
$$;

create or replace function public.negocio_cobra_en_linea(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.negocio_acepta_anticipo(p_negocio_id) or public.negocio_cobra_con_mercadopago(p_negocio_id) or public.negocio_cobra_con_wompi(p_negocio_id);
$$;

-- ═══ 5. Guardas del cobro ═══
create or replace function public.trg_bloquear_mercadopago()
returns trigger language plpgsql set search_path = public as $$
declare v text;
begin
  if tg_table_name = 'pago' then
    v := upper(replace(coalesce(new.pasarela, ''), '_', ''));
    if v in ('MERCADOPAGO', 'WOMPI') and public.beneficiario_pago(new.tipo) is distinct from 'NEGOCIO' then
      -- El dinero de TAWILSTACK se cobra únicamente con Bold: nunca por la cuenta de Mercado Pago ni de Wompi de nadie.
      raise exception '%', case when v = 'WOMPI' then 'WOMPI_SOLO_COBROS_DE_BARBERIA' else 'MERCADOPAGO_SOLO_COBROS_DE_BARBERIA' end;
    end if;
  end if;
  return new;
end $$;

create or replace function public.trg_pago_cuenta_cobro()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_benef text; v_conexion uuid;
begin
  v_benef := public.beneficiario_pago(new.tipo);
  if coalesce(new.pasarela, '') = 'WOMPI' then
    if v_benef is distinct from 'NEGOCIO' then raise exception 'WOMPI_SOLO_COBROS_DE_BARBERIA'; end if;
    -- Solo al crear el cobro: después, confirmar o rechazar un pago ya iniciado no depende de que la cuenta siga activa.
    if tg_op = 'INSERT' and not public.negocio_cobra_con_wompi(new.negocio_id) then raise exception 'NEGOCIO_SIN_CUENTA_PAGO'; end if;
    new.cuenta_cobro := 'NEGOCIO';
    new.conexion_pago_id := null;
    new.marketplace_fee := 0;   -- StylerNow no retiene nada: el 100 % va a la cuenta de la barbería
    return new;
  end if;
  if coalesce(new.pasarela, '') not in ('MERCADOPAGO', 'MERCADO_PAGO') then
    new.cuenta_cobro := coalesce(new.cuenta_cobro, v_benef);
    return new;
  end if;

  if v_benef = 'NEGOCIO' then
    select id into v_conexion from public.conexion_pago_negocio
     where negocio_id = new.negocio_id and proveedor = 'MERCADOPAGO' and estado = 'CONECTADA';
    if v_conexion is null then raise exception 'NEGOCIO_SIN_CUENTA_PAGO'; end if;
    new.cuenta_cobro := 'NEGOCIO';
    new.conexion_pago_id := v_conexion;
    select round(new.monto * coalesce(n.comision_plataforma_pct, 0) / 100, 0) into new.marketplace_fee
      from public.negocio n where n.id = new.negocio_id;
    new.marketplace_fee := least(coalesce(new.marketplace_fee, 0), new.monto);
  else
    new.cuenta_cobro := 'PLATAFORMA';
    new.conexion_pago_id := null;
  end if;
  return new;
end $$;

create or replace function public._pago_proveedor(p public.pago)
returns text language sql immutable set search_path = public as $$
  select case upper(coalesce(p.pasarela, '')) when 'BOLD' then 'BOLD' when 'WOMPI' then 'WOMPI' else 'MERCADOPAGO' end
$$;

-- crear_pago_sena: misma firma y mismas reglas; solo cambia la pasarela (Wompi si la barbería lo tiene activo).
create or replace function public.crear_pago_sena(p_reserva_id uuid)
returns public.pago language plpgsql security definer set search_path = public as $$
declare
  v_cliente uuid := auth.uid();
  v_reserva public.reserva;
  v_pago public.pago;
begin
  perform public._exigir_operativo_reserva(p_reserva_id);
  perform pg_advisory_xact_lock(hashtextextended('sena:' || p_reserva_id::text, 0));
  if v_cliente is null then raise exception 'NO_AUTENTICADO'; end if;

  select * into v_reserva from public.reserva where id = p_reserva_id and cliente_id = v_cliente;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;

  if exists (select 1 from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'APROBADO') then
    raise exception 'PAGO_YA_PROCESADO';
  end if;
  if v_reserva.estado <> 'PENDIENTE_PAGO' then raise exception 'RESERVA_NO_PAGABLE'; end if;

  select * into v_pago from public.pago where reserva_id = p_reserva_id and tipo = 'SENA' and estado = 'PENDIENTE' order by created_at desc limit 1;
  if found then return v_pago; end if;

  insert into public.pago (reserva_id, negocio_id, tipo, monto, estado, pasarela)
  values (p_reserva_id, v_reserva.negocio_id, 'SENA', v_reserva.monto_sena, 'PENDIENTE',
          case when public.negocio_cobra_con_wompi(v_reserva.negocio_id) then 'WOMPI' else 'MERCADO_PAGO' end)
  returning * into v_pago;
  return v_pago;
end $$;

-- ═══ 6. Permisos (los tres roles, siempre) ═══
revoke all on function public.wompi_credenciales_guardar(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.wompi_credenciales_estado(uuid) from public, anon, authenticated;
revoke all on function public.wompi_credenciales_activar(uuid, boolean) from public, anon, authenticated;
revoke all on function public.wompi_credenciales_borrar(uuid) from public, anon, authenticated;
grant execute on function public.wompi_credenciales_guardar(uuid, text, text, text, text) to authenticated;
grant execute on function public.wompi_credenciales_estado(uuid) to authenticated;
grant execute on function public.wompi_credenciales_activar(uuid, boolean) to authenticated;
grant execute on function public.wompi_credenciales_borrar(uuid) to authenticated;

revoke all on function public.wompi_marcar_verificada(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.wompi_marcar_eventos_verificados(uuid) from public, anon, authenticated;
revoke all on function public.wompi_registrar_intento(uuid) from public, anon, authenticated;
revoke all on function public.wompi_intento_actualizar(text, text, text) from public, anon, authenticated;
grant execute on function public.wompi_marcar_verificada(uuid, boolean, text) to service_role;
grant execute on function public.wompi_marcar_eventos_verificados(uuid) to service_role;
grant execute on function public.wompi_registrar_intento(uuid) to service_role;
grant execute on function public.wompi_intento_actualizar(text, text, text) to service_role;

revoke all on function public.negocio_cobra_con_wompi(uuid) from public, anon, authenticated;
revoke all on function public.negocio_proveedor_en_linea(uuid) from public, anon, authenticated;
grant execute on function public.negocio_cobra_con_wompi(uuid) to anon, authenticated, service_role;
grant execute on function public.negocio_proveedor_en_linea(uuid) to anon, authenticated, service_role;
