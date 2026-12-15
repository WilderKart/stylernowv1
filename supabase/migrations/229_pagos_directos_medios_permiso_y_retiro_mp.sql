-- 229 · Pagos directos a barberías: medios de pago por negocio (datos cifrados en la app), permiso individual para verificar
--       pagos, comprobantes PDF, y retiro de Mercado Pago como proveedor (sin borrar historial).
--
-- Autorización del propietario del producto, 2026-12-14 (Fase 2). Reversión: 229_..._REVERSION.sql.txt.
--
-- Qué hace
--  1. `negocio_medio_pago`: un negocio, varios medios (Nequi, Daviplata, llave, cuenta bancaria, QR, enlace), cada uno con su
--     interruptor. Los datos sensibles (celular, llave, enlace, número de cuenta) se guardan CIFRADOS por la aplicación
--     (AES-256-GCM, clave en el entorno del servidor, nunca en esta base). La base solo guarda texto cifrado y una máscara.
--  2. `pago_reserva`: medio usado, referencia del banco, monto confirmado, rol y sede de quien verificó.
--  3. Permiso `puede_verificar_pagos_directos` en `vinculo_staff_negocio` (apagado por defecto). Solo el propietario (o SuperSU)
--     lo concede; solo administradores y Guardians pueden tenerlo; se apaga solo si el vínculo se suspende o se retira.
--  4. `puede_verificar_pago_directo(negocio, sede)`: propietario y SuperSU siempre; administrador con permiso en todo su negocio;
--     Guardian con permiso solo en su sede. Reemplaza a `_es_dueno_o_supersu` en verificar y rechazar. Los comprobantes
--     (archivos) solo los lee el propietario, SuperSU, un verificador de ese ámbito y el propio cliente.
--  5. `registrar_pago_directo_reserva` recibe el medio usado y la referencia (se elimina la firma anterior).
--  6. `_anticipo_descontado_reserva`: el POS solo descuenta un pago VERIFICADO.
--  7. Bucket `pagos-directos`: admite PDF.
--  8. Mercado Pago: se impide crear nuevos pagos o conexiones con ese proveedor. Tablas, columnas y filas históricas se conservan.
--
-- No cambia: el bloqueo del horario (EXCLUDE gist de la 008), `expirar_reservas_vencidas` (pg_cron cada 5 min, 223), la ventana
-- de 10 minutos para pagar, el plazo de verificación del negocio (60 min por defecto) ni los cupos de los planes.
-- Aditiva e idempotente (create if not exists / create or replace / drop de la firma anterior).

begin;

-- ════════════════════════════════════════════════════════════════════════
-- 1. Medios de pago del negocio
-- ════════════════════════════════════════════════════════════════════════
create table if not exists public.negocio_medio_pago (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  tipo text not null check (tipo in ('NEQUI', 'DAVIPLATA', 'LLAVE', 'CUENTA_BANCARIA', 'QR', 'LINK')),
  activo boolean not null default false,
  titular text,
  llave_tipo text check (llave_tipo is null or llave_tipo in ('CELULAR', 'CORREO', 'DOCUMENTO', 'ALFANUMERICA')),
  entidad text,
  cuenta_tipo text check (cuenta_tipo is null or cuenta_tipo in ('AHORROS', 'CORRIENTE')),
  identificador_cifrado text,      -- celular, llave o enlace: texto cifrado por la aplicación (v1.<iv>.<tag>.<datos>)
  cuenta_numero_cifrado text,      -- número de cuenta: texto cifrado por la aplicación
  mascara text,                    -- vista enmascarada para listados, p. ej. «••••1234»
  qr_path text,                    -- ruta en el bucket privado `pagos-directos`: <negocio_id>/qr/<archivo>
  instrucciones text,
  orden integer not null default 0,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint medio_pago_largos check (
    coalesce(length(titular), 0) <= 80 and coalesce(length(entidad), 0) <= 60 and coalesce(length(instrucciones), 0) <= 500
    and coalesce(length(identificador_cifrado), 0) <= 700 and coalesce(length(cuenta_numero_cifrado), 0) <= 700
    and coalesce(length(mascara), 0) <= 40),
  constraint medio_pago_cifrado_formato check (
    (identificador_cifrado is null or identificador_cifrado ~ '^v[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')
    and (cuenta_numero_cifrado is null or cuenta_numero_cifrado ~ '^v[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')),
  constraint medio_pago_qr_ruta check (qr_path is null or qr_path like (negocio_id::text || '/qr/%')),
  -- Para activar un medio debe estar completo según su tipo.
  constraint medio_pago_activo_completo check (
    not activo or case tipo
      when 'NEQUI' then identificador_cifrado is not null
      when 'DAVIPLATA' then identificador_cifrado is not null
      when 'LLAVE' then identificador_cifrado is not null and llave_tipo is not null
      when 'LINK' then identificador_cifrado is not null
      when 'CUENTA_BANCARIA' then cuenta_numero_cifrado is not null and entidad is not null and cuenta_tipo is not null
      when 'QR' then qr_path is not null
      else false end)
);
-- Un solo Nequi, un solo Daviplata y un solo QR por negocio; llaves, cuentas y enlaces pueden ser varios.
create unique index if not exists medio_pago_unico_por_tipo on public.negocio_medio_pago (negocio_id, tipo) where tipo in ('NEQUI', 'DAVIPLATA', 'QR');
create index if not exists medio_pago_negocio_idx on public.negocio_medio_pago (negocio_id, activo, orden);
-- Un medio de pago no puede cambiar de barbería (blindaje de la migración 179).
drop trigger if exists trg_negocio_id_inmutable on public.negocio_medio_pago;
create trigger trg_negocio_id_inmutable before update on public.negocio_medio_pago
  for each row execute function public.proteger_negocio_id_inmutable();

alter table public.negocio_medio_pago enable row level security;
-- Los datos de cuenta NO son públicos ni de todo el equipo: solo el propietario y SuperSU leen y escriben. El cliente los recibe
-- (cifrados) por medios_pago_para_reserva, solo de su propia reserva; el servidor los descifra tras comprobar esa pertenencia.
drop policy if exists medio_pago_nuevo_select on public.negocio_medio_pago;
create policy medio_pago_nuevo_select on public.negocio_medio_pago for select to authenticated
  using (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false));
drop policy if exists medio_pago_nuevo_insert on public.negocio_medio_pago;
create policy medio_pago_nuevo_insert on public.negocio_medio_pago for insert to authenticated
  with check (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false));
drop policy if exists medio_pago_nuevo_update on public.negocio_medio_pago;
create policy medio_pago_nuevo_update on public.negocio_medio_pago for update to authenticated
  using (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false))
  with check (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false));
drop policy if exists medio_pago_nuevo_delete on public.negocio_medio_pago;
create policy medio_pago_nuevo_delete on public.negocio_medio_pago for delete to authenticated
  using (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_supersu(), false));
revoke all on public.negocio_medio_pago from public, anon, authenticated;
grant select, insert, update, delete on public.negocio_medio_pago to authenticated;
grant all on public.negocio_medio_pago to service_role;

create or replace function public.trg_negocio_medio_pago_sello() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and (new.negocio_id is distinct from old.negocio_id or new.tipo is distinct from old.tipo) then
    raise exception 'MEDIO_PAGO_CAMPO_INMUTABLE';
  end if;
  return new;
end $$;
revoke all on function public.trg_negocio_medio_pago_sello() from public, anon, authenticated;
drop trigger if exists trg_negocio_medio_pago_sello on public.negocio_medio_pago;
create trigger trg_negocio_medio_pago_sello before insert or update on public.negocio_medio_pago
  for each row execute function public.trg_negocio_medio_pago_sello();

-- ════════════════════════════════════════════════════════════════════════
-- 2. pago_reserva: medio, referencia, monto confirmado, rol y sede del verificador
-- ════════════════════════════════════════════════════════════════════════
alter table public.pago_reserva
  add column if not exists medio_id uuid references public.negocio_medio_pago(id) on delete set null,
  add column if not exists medio_tipo text,
  add column if not exists medio_mascara text,
  add column if not exists referencia_transaccion text,
  add column if not exists monto_confirmado numeric(12,2),
  add column if not exists revisado_rol text,
  add column if not exists revisado_sede_id uuid;
create index if not exists pago_reserva_medio_id_idx on public.pago_reserva (medio_id) where medio_id is not null;
alter table public.pago_reserva drop constraint if exists pago_reserva_referencia_largo;
alter table public.pago_reserva add constraint pago_reserva_referencia_largo
  check (referencia_transaccion is null or length(referencia_transaccion) between 3 and 60);
alter table public.pago_reserva drop constraint if exists pago_reserva_monto_confirmado_chk;
alter table public.pago_reserva add constraint pago_reserva_monto_confirmado_chk
  check (monto_confirmado is null or monto_confirmado > 0);

-- ════════════════════════════════════════════════════════════════════════
-- 3. Permiso individual: puede_verificar_pagos_directos
-- ════════════════════════════════════════════════════════════════════════
alter table public.vinculo_staff_negocio
  add column if not exists puede_verificar_pagos_directos boolean not null default false;
comment on column public.vinculo_staff_negocio.puede_verificar_pagos_directos is
  'Permiso individual (apagado por defecto) para consultar, confirmar y rechazar pagos directos. Solo lo concede el propietario o SuperSU; solo administradores (negocio) y Guardians (su sede) pueden tenerlo.';

create or replace function public.trg_vinculo_permiso_pagos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Pérdida de condición: se apaga solo.
  if new.estado in ('SUSPENDIDO', 'RETIRADO') or not (new.es_admin or new.es_guardian) then
    new.puede_verificar_pagos_directos := false;
    return new;
  end if;
  if new.puede_verificar_pagos_directos and (tg_op = 'INSERT' or old.puede_verificar_pagos_directos is distinct from true) then
    -- Solo el propietario del negocio o SuperSU conceden el permiso; nadie se lo concede a sí mismo ni a otros por otra vía.
    if not (coalesce(public.is_barberia_de(new.negocio_id), false) or coalesce(public.is_supersu(), false)) then
      raise exception 'PERMISO_SOLO_PROPIETARIO';
    end if;
    if new.staff_id is not distinct from auth.uid() and not coalesce(public.is_supersu(), false) then
      raise exception 'PERMISO_NO_AUTOCONCEDIBLE';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.trg_vinculo_permiso_pagos() from public, anon, authenticated;
drop trigger if exists trg_vinculo_permiso_pagos on public.vinculo_staff_negocio;
create trigger trg_vinculo_permiso_pagos before insert or update on public.vinculo_staff_negocio
  for each row execute function public.trg_vinculo_permiso_pagos();

-- El propietario concede o revoca desde la administración de su equipo (nunca desde el navegador con la tabla: RPC).
create or replace function public.vinculo_fijar_permiso_pagos(p_vinculo_id uuid, p_puede boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v public.vinculo_staff_negocio;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v from public.vinculo_staff_negocio where id = p_vinculo_id for update;
  if not found then raise exception 'VINCULO_NO_ENCONTRADO'; end if;
  if not (coalesce(public.is_barberia_de(v.negocio_id), false) or coalesce(public.is_supersu(), false)) then raise exception 'NO_AUTORIZADO'; end if;
  if p_puede and v.estado <> 'ACTIVO' then raise exception 'VINCULO_NO_ACTIVO'; end if;
  if p_puede and not (v.es_admin or v.es_guardian) then raise exception 'PERMISO_SOLO_ADMIN_O_GUARDIAN'; end if;
  if v.puede_verificar_pagos_directos is not distinct from p_puede then return; end if;
  update public.vinculo_staff_negocio set puede_verificar_pagos_directos = p_puede, updated_at = now() where id = v.id;
  perform public._auditar_pago('vinculo_staff_negocio', v.id, case when p_puede then 'PERMISO_PAGOS_CONCEDIDO' else 'PERMISO_PAGOS_REVOCADO' end,
    v.negocio_id, null, jsonb_build_object('puede_verificar_pagos_directos', v.puede_verificar_pagos_directos),
    jsonb_build_object('puede_verificar_pagos_directos', p_puede, 'staff_id', v.staff_id));
end $$;
revoke all on function public.vinculo_fijar_permiso_pagos(uuid, boolean) from public, anon;
grant execute on function public.vinculo_fijar_permiso_pagos(uuid, boolean) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 4. ¿Puede el actor verificar pagos directos en este negocio y sede?
-- ════════════════════════════════════════════════════════════════════════
create or replace function public.puede_verificar_pago_directo(p_negocio_id uuid, p_sede_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then false
    when coalesce(public.is_supersu(), false) then true
    when coalesce(public.is_barberia_de(p_negocio_id), false) then true
    else coalesce((
      select true from public.vinculo_staff_negocio v
       where v.staff_id = auth.uid() and v.negocio_id = p_negocio_id and v.estado = 'ACTIVO'
         and v.puede_verificar_pagos_directos
         and (v.es_admin or (v.es_guardian and p_sede_id is not null and v.sede_activa_id = p_sede_id))
       limit 1), false)
  end
$$;
revoke all on function public.puede_verificar_pago_directo(uuid, uuid) from public, anon;
grant execute on function public.puede_verificar_pago_directo(uuid, uuid) to authenticated, service_role;

create or replace function public._rol_verificador(p_negocio_id uuid, p_sede_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when coalesce(public.is_supersu(), false) then 'SUPERSU'
    when coalesce(public.is_barberia_de(p_negocio_id), false) then 'BARBERIA'
    when exists (select 1 from public.vinculo_staff_negocio v where v.staff_id = auth.uid() and v.negocio_id = p_negocio_id and v.estado = 'ACTIVO' and v.es_admin) then 'ADMIN'
    else 'GUARDIAN' end
$$;
revoke all on function public._rol_verificador(uuid, uuid) from public, anon, authenticated;

-- Lectura de pago_reserva: el cliente, el propietario, SuperSU, el personal interno (solo estado y montos, lo usa el POS)
-- se mantiene; los COMPROBANTES (archivos) se restringen a continuación.
-- Archivos del bucket: comprobantes solo para el propietario, SuperSU, un verificador del ámbito y el propio cliente; los QR
-- siguen visibles para el personal interno y los clientes con reserva.
drop policy if exists pagos_directos_select on storage.objects;
create policy pagos_directos_select on storage.objects for select to authenticated
using (
  bucket_id = 'pagos-directos' and (
    coalesce(public.is_supersu(), false)
    or ((storage.foldername(name))[2] = 'qr' and (
          coalesce(public.tiene_acceso_interno(((storage.foldername(name))[1])::uuid), false)
          or exists (select 1 from public.reserva r
                      where r.negocio_id::text = (storage.foldername(objects.name))[1]
                        and r.cliente_id = (select auth.uid())
                        and r.estado in ('PENDIENTE_PAGO', 'CONFIRMADA'))))
    or ((storage.foldername(name))[2] <> 'qr' and (
          exists (select 1 from public.reserva r
                   where r.id::text = (storage.foldername(objects.name))[2]
                     and r.negocio_id::text = (storage.foldername(objects.name))[1]
                     and (r.cliente_id = (select auth.uid()) or coalesce(public.puede_verificar_pago_directo(r.negocio_id, r.sede_id), false)))))
  )
);

-- PDF como comprobante (mismo tope de 2 MB; la aplicación valida los bytes mágicos «%PDF-»).
update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] where id = 'pagos-directos';

-- ════════════════════════════════════════════════════════════════════════
-- 5. Medios para el cliente (cifrados; el servidor descifra tras comprobar que la reserva es suya)
-- ════════════════════════════════════════════════════════════════════════
create or replace function public.medios_pago_para_reserva(p_reserva_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.reserva; v_medios jsonb; v_legacy boolean;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reserva where id = p_reserva_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'tipo', m.tipo, 'titular', m.titular, 'llave_tipo', m.llave_tipo, 'entidad', m.entidad,
           'cuenta_tipo', m.cuenta_tipo, 'identificador_cifrado', m.identificador_cifrado,
           'cuenta_numero_cifrado', m.cuenta_numero_cifrado, 'mascara', m.mascara, 'qr_path', m.qr_path,
           'instrucciones', m.instrucciones) order by m.orden, m.created_at), '[]'::jsonb)
    into v_medios
    from public.negocio_medio_pago m where m.negocio_id = r.negocio_id and m.activo;
  select coalesce(l.activo, false) into v_legacy from public.negocio_medio_pago_directo l where l.negocio_id = r.negocio_id;
  return jsonb_build_object(
    'activo', jsonb_array_length(v_medios) > 0,
    'medios', v_medios,
    'monto_anticipo', r.monto_sena, 'monto_total', r.monto_total,
    'referencia', 'CITA-' || upper(substr(replace(r.id::text, '-', ''), 1, 6)),
    'saldo_pendiente', coalesce((select saldo_actual from public.cliente_saldo_pendiente
                                  where negocio_id = r.negocio_id and cliente_id = r.cliente_id), 0));
end $$;
revoke all on function public.medios_pago_para_reserva(uuid) from public, anon;
grant execute on function public.medios_pago_para_reserva(uuid) to authenticated;

-- El negocio acepta anticipo si tiene al menos un medio activo (nuevo modelo) o el interruptor antiguo encendido (histórico).
create or replace function public.negocio_acepta_anticipo(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.negocio_medio_pago m where m.negocio_id = p_negocio_id and m.activo)
      or exists (select 1 from public.negocio_medio_pago_directo m where m.negocio_id = p_negocio_id and m.activo);
$$;

-- «Cobra en línea» ya no significa «tiene Mercado Pago conectado» (retirado): significa que el negocio tiene al menos un medio de pago directo activo.
create or replace function public.negocio_cobra_en_linea(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.negocio_acepta_anticipo(p_negocio_id);
$$;

-- La aceptación de la información del pago directo (210) ahora admite los medios nuevos: el destino queda con datos ENMASCARADOS.
create or replace function public.aceptar_informacion_pago_directo(p_reserva_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.reserva;
  m public.negocio_medio_pago_directo;
  v_id uuid;
  v_texto text := public.texto_info_pago_directo();
  v_destino jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reserva where id = p_reserva_id for update;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  select id into v_id from public.aceptacion_info_pago_directo where reserva_id = p_reserva_id;
  if found then return v_id; end if;
  if not (r.estado = 'PENDIENTE_PAGO' or (r.estado = 'CANCELADA' and r.cancelado_motivo = 'PAGO_EXPIRADO')) then
    raise exception 'RESERVA_NO_PAGABLE';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', x.tipo, 'mascara', x.mascara, 'titular', x.titular) order by x.orden), '[]'::jsonb)
    into v_destino from public.negocio_medio_pago x where x.negocio_id = r.negocio_id and x.activo;
  if jsonb_array_length(v_destino) > 0 then
    v_destino := jsonb_build_object('medios', v_destino);
  else
    select * into m from public.negocio_medio_pago_directo where negocio_id = r.negocio_id;
    if not found or not m.activo then raise exception 'PAGO_DIRECTO_NO_DISPONIBLE'; end if;
    v_destino := jsonb_build_object('llave_breb', m.llave_breb, 'nequi', m.nequi, 'daviplata', m.daviplata, 'link_pago', m.link_pago,
                                    'tiene_qr', m.qr_path is not null);
  end if;
  insert into public.aceptacion_info_pago_directo
    (reserva_id, cliente_id, negocio_id, texto_aceptado, version_texto, destino, monto_sena, monto_total, hora_inicio_reserva)
  values (p_reserva_id, auth.uid(), r.negocio_id, v_texto, md5(v_texto), v_destino,
          coalesce(r.monto_sena, 0), coalesce(r.monto_total, 0), r.hora_inicio)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.aceptar_informacion_pago_directo(uuid) from public, anon, authenticated;
grant execute on function public.aceptar_informacion_pago_directo(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 6. Registrar el comprobante: medio usado y referencia. Se elimina la firma anterior (evita llamadas ambiguas).
-- ════════════════════════════════════════════════════════════════════════
drop function if exists public.registrar_pago_directo_reserva(uuid, numeric, text, text);

create or replace function public.registrar_pago_directo_reserva(
  p_reserva_id uuid, p_monto_reportado numeric, p_comprobante_url text, p_comprobante_hash text,
  p_medio_id uuid default null, p_referencia_transaccion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.reserva; m public.negocio_medio_pago_directo; v_id uuid; v_ref text; v_owner uuid;
  v_expirada boolean; v_recuperada boolean := true; v_rec jsonb;
  v_medio public.negocio_medio_pago; v_hay_nuevos boolean; v_refx text; v_notif uuid;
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

  if p_monto_reportado is null or p_monto_reportado <= 0 or p_monto_reportado > r.monto_total then raise exception 'MONTO_INVALIDO'; end if;
  if p_monto_reportado < r.monto_sena then raise exception 'MONTO_MENOR_AL_ANTICIPO'; end if;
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
                                     medio_id, medio_tipo, medio_mascara, referencia_transaccion)
    values (r.id, r.negocio_id, r.cliente_id, 'TRANSFERENCIA_DIRECTA', 'REPORTADO', r.monto_sena, p_monto_reportado,
            p_comprobante_url, p_comprobante_hash, v_ref,
            v_medio.id, v_medio.tipo, v_medio.mascara, v_refx)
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
    jsonb_build_object('reserva_id', r.id, 'monto_reportado', p_monto_reportado, 'monto_esperado', r.monto_sena, 'referencia', v_ref,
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
        public._notif_datos_reserva(r, true) || jsonb_build_object('monto', public._notif_monto(p_monto_reportado, r.negocio_id), 'ruta', '/panel/pagos'),
        'pagodirecto:' || v_id::text || ':' || v_notif::text, array['EMAIL', 'PUSH', 'PANEL']);
    end loop;
  exception when others then
    null;
  end;
  return v_id;
end $$;
revoke all on function public.registrar_pago_directo_reserva(uuid, numeric, text, text, uuid, text) from public, anon;
grant execute on function public.registrar_pago_directo_reserva(uuid, numeric, text, text, uuid, text) to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 7. Verificar y rechazar: ahora con el permiso individual y por sede; rol y sede quedan registrados
-- ════════════════════════════════════════════════════════════════════════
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

  v_rol := public._rol_verificador(p.negocio_id, r.sede_id);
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
    jsonb_build_object('estado', 'VERIFICADO', 'reserva_id', p.reserva_id, 'rol', v_rol, 'sede_id', r.sede_id,
                       'monto_confirmado', p.monto_reportado,
                       'reserva_estado', case when r.estado = 'PENDIENTE_PAGO' then 'CONFIRMADA' else r.estado::text end));
end $$;

create or replace function public.anular_cita_por_pago_invalido(p_reserva_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.reserva; p public.pago_reserva; v_rol text;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into r from public.reserva where id = p_reserva_id for update;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public.puede_verificar_pago_directo(r.negocio_id, r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 10 then raise exception 'MOTIVO_OBLIGATORIO'; end if;
  if r.estado not in ('CONFIRMADA', 'PENDIENTE_PAGO') then raise exception 'RESERVA_NO_ANULABLE'; end if;
  select * into p from public.pago_reserva
    where reserva_id = r.id and metodo = 'TRANSFERENCIA_DIRECTA' and estado = 'REPORTADO' for update;
  if not found then raise exception 'PAGO_NO_ANULABLE'; end if;

  v_rol := public._rol_verificador(r.negocio_id, r.sede_id);
  update public.pago_reserva set estado = 'RECHAZADO', motivo_rechazo = trim(p_motivo), revisado_por = auth.uid(), revisado_at = now(),
         revisado_rol = v_rol, revisado_sede_id = r.sede_id
    where id = p.id;
  update public.reserva set estado = 'CANCELADA', cancelado_por = 'NEGOCIO', cancelado_motivo = 'PAGO_NO_VERIFICADO', updated_at = now()
    where id = r.id;
  perform public._auditar_pago('reserva', r.id, 'CITA_ANULADA_PAGO_NO_VERIFICADO', r.negocio_id, trim(p_motivo),
    jsonb_build_object('estado', r.estado, 'pago_estado', p.estado),
    jsonb_build_object('estado', 'CANCELADA', 'pago_id', p.id, 'rol', v_rol, 'sede_id', r.sede_id));
  perform public._notificar(r.cliente_id, 'CITA_CANCELADA', 'Tu cita fue cancelada',
    'El negocio no pudo verificar tu pago, por eso la cita se canceló. Puedes reservar de nuevo cuando quieras.',
    'Your appointment was cancelled', 'The business could not verify your payment, so the appointment was cancelled.',
    r.id, r.negocio_id, 'pago_no_verificado:' || r.id::text);
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 8. El POS solo descuenta un pago VERIFICADO (por el monto que confirmó el negocio)
-- ════════════════════════════════════════════════════════════════════════
create or replace function public._anticipo_descontado_reserva(p_reserva_id uuid)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare v_total numeric; v_sena numeric; v_pago record;
begin
  select monto_total, monto_sena into v_total, v_sena from public.reserva where id = p_reserva_id;
  if not found then return 0; end if;
  select estado, monto_reportado, monto_confirmado into v_pago from public.pago_reserva
    where reserva_id = p_reserva_id and metodo = 'TRANSFERENCIA_DIRECTA'
    order by (estado <> 'RECHAZADO') desc, created_at desc limit 1;
  if not found then return least(coalesce(v_sena, 0), v_total); end if;
  -- REPORTADO (nadie ha comprobado el dinero) y RECHAZADO no cuentan como recibidos.
  if v_pago.estado <> 'VERIFICADO' then return 0; end if;
  return least(coalesce(v_pago.monto_confirmado, v_pago.monto_reportado), v_total);
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- 9. Estado derivado (nombres del modelo) sin tocar los enums existentes
-- ════════════════════════════════════════════════════════════════════════
create or replace view public.pago_directo_estado with (security_invoker = true) as
select r.id as reserva_id, r.negocio_id, r.sede_id, r.cliente_id, r.hora_inicio,
       pr.id as pago_id, pr.estado as pago_estado, pr.monto_esperado, pr.monto_reportado, pr.monto_confirmado,
       pr.medio_tipo, pr.referencia_transaccion, pr.created_at as comprobante_enviado_at, r.expira_at,
       case
         when pr.id is null and r.estado = 'PENDIENTE_PAGO' then 'PENDING_PAYMENT'
         when pr.estado = 'REPORTADO' and r.estado = 'PENDIENTE_PAGO' then 'AWAITING_CONFIRMATION'
         when pr.estado = 'VERIFICADO' then 'CONFIRMED'
         when pr.estado = 'RECHAZADO' then 'REJECTED'
         when r.estado = 'CANCELADA' and r.cancelado_motivo in ('VERIFICACION_VENCIDA', 'PAGO_EXPIRADO') then 'EXPIRED'
         when r.estado = 'CANCELADA' then 'CANCELLED'
         else r.estado::text end as estado_directo
  from public.reserva r
  left join lateral (select * from public.pago_reserva x where x.reserva_id = r.id order by (x.estado <> 'RECHAZADO') desc, x.created_at desc limit 1) pr on true;
revoke all on public.pago_directo_estado from public, anon;
grant select on public.pago_directo_estado to authenticated;

-- ════════════════════════════════════════════════════════════════════════
-- 10. Mercado Pago: sin nuevos cobros ni nuevas conexiones (el historial se conserva)
-- ════════════════════════════════════════════════════════════════════════
-- Un pago sin pasarela explícita ya no puede heredar Mercado Pago: el valor por defecto pasa a Bold.
alter table public.pago alter column pasarela set default 'BOLD';

create or replace function public.trg_bloquear_mercadopago() returns trigger
language plpgsql set search_path = public as $$
declare v text;
begin
  if tg_table_name = 'pago' then
    v := upper(replace(coalesce(new.pasarela, ''), '_', ''));
  else
    v := upper(replace(coalesce(new.proveedor, ''), '_', ''));
  end if;
  if v = 'MERCADOPAGO' then raise exception 'MERCADOPAGO_RETIRADO'; end if;
  return new;
end $$;
revoke all on function public.trg_bloquear_mercadopago() from public, anon, authenticated;
drop trigger if exists trg_bloquear_mercadopago on public.pago;
create trigger trg_bloquear_mercadopago before insert on public.pago
  for each row execute function public.trg_bloquear_mercadopago();
drop trigger if exists trg_bloquear_mercadopago on public.conexion_pago_negocio;
create trigger trg_bloquear_mercadopago before insert on public.conexion_pago_negocio
  for each row execute function public.trg_bloquear_mercadopago();

commit;
