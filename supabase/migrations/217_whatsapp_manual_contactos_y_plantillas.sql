-- 217 · WhatsApp manual (Click to Chat · wa.me): registro manual de contactos y plantillas editables por negocio.
--
-- QUÉ ES: StylerNow prepara el mensaje y abre WhatsApp con el chat y el texto prellenados; la persona lo envía a mano. Abrir WhatsApp NO envía nada,
-- así que aquí no existe ningún estado «enviado», «entregado» ni «leído»: solo lo que el usuario declara (contacto realizado, no se pudo, respondió).
-- QUÉ NO ES: no usa API, ni proveedor, ni créditos, ni wallets, ni cobros. No toca el módulo whatsapp_* de la migración 120 (queda intacto para una fase futura).
--
-- Zero Trust: las tablas solo se LEEN con RLS; toda escritura pasa por funciones SECURITY DEFINER que verifican el rol y el negocio en el servidor.

-- ── 1. Registro manual de contactos ─────────────────────────────────────────
create table if not exists public.contacto_cliente_manual (
  id             uuid primary key default gen_random_uuid(),
  negocio_id     uuid not null references public.negocio(id) on delete cascade,
  reserva_id     uuid references public.reserva(id) on delete cascade,
  cliente_id     uuid not null references public.perfil(id) on delete cascade,
  canal          text not null default 'WHATSAPP_MANUAL' check (canal = 'WHATSAPP_MANUAL'),
  motivo         text not null check (motivo in ('CONFIRMACION','RECORDATORIO','SOLICITAR_CONFIRMACION','REPROGRAMACION','CANCELACION',
                                                  'UBICACION','AGRADECIMIENTO','SEGUIMIENTO','INFORMACION','PERSONALIZADO')),
  -- PENDIENTE solo existe para poder deshacer un registro; «pendiente de contacto» en pantalla es la AUSENCIA de registro.
  estado         text not null check (estado in ('PENDIENTE','CONTACTO_REALIZADO','NO_SE_PUDO_CONTACTAR','CLIENTE_RESPONDIO')),
  dia            date not null default ((now() at time zone 'America/Bogota')::date),
  registrado_por uuid not null references auth.users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table public.contacto_cliente_manual is 'Registro MANUAL de contactos por WhatsApp (wa.me). No es un estado de entrega: lo declara el usuario.';

-- Un registro por (negocio, cliente, motivo, reserva) y día: repetir el mismo contacto el mismo día actualiza el estado, no duplica.
create unique index if not exists contacto_manual_unico_dia
  on public.contacto_cliente_manual (negocio_id, cliente_id, motivo, (coalesce(reserva_id, '00000000-0000-0000-0000-000000000000'::uuid)), dia);
create index if not exists contacto_manual_reserva_idx on public.contacto_cliente_manual (reserva_id) where reserva_id is not null;
create index if not exists contacto_manual_negocio_idx on public.contacto_cliente_manual (negocio_id, created_at desc);
create index if not exists contacto_manual_cliente_idx on public.contacto_cliente_manual (cliente_id);
create index if not exists contacto_manual_usuario_idx on public.contacto_cliente_manual (registrado_por);

alter table public.contacto_cliente_manual enable row level security;
revoke all on table public.contacto_cliente_manual from public, anon, authenticated;
grant select on table public.contacto_cliente_manual to authenticated;
grant all on table public.contacto_cliente_manual to service_role;

drop policy if exists contacto_manual_select on public.contacto_cliente_manual;
create policy contacto_manual_select on public.contacto_cliente_manual for select to authenticated using (
  public.is_barberia_de(negocio_id)
  or registrado_por = (select auth.uid())
  or (reserva_id is not null and exists (
        select 1 from public.reserva r
         where r.id = contacto_cliente_manual.reserva_id
           and (public.is_guardian_de_sede(r.sede_id) or r.staff_id = (select auth.uid()))))
  or (reserva_id is null and public.is_guardian_de_negocio(negocio_id))
);

-- ── 2. Función: registrar un contacto (único camino de escritura) ───────────
create or replace function public.whatsapp_manual_registrar_contacto(
  p_reserva_id uuid, p_cliente_id uuid, p_negocio_id uuid, p_motivo text, p_estado text
) returns uuid
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  r public.reserva;
  v_negocio uuid; v_cliente uuid; v_id uuid; v_antes text;
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  if p_motivo is null or p_motivo not in ('CONFIRMACION','RECORDATORIO','SOLICITAR_CONFIRMACION','REPROGRAMACION','CANCELACION',
                                            'UBICACION','AGRADECIMIENTO','SEGUIMIENTO','INFORMACION','PERSONALIZADO')
     or p_estado is null or p_estado not in ('PENDIENTE','CONTACTO_REALIZADO','NO_SE_PUDO_CONTACTAR','CLIENTE_RESPONDIO') then
    raise exception 'DATOS_INVALIDOS';
  end if;

  if p_reserva_id is not null then
    -- El negocio y el cliente salen de la RESERVA, nunca de lo que mande el navegador.
    select * into r from public.reserva where id = p_reserva_id;
    if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
    v_negocio := r.negocio_id; v_cliente := r.cliente_id;
    if p_cliente_id is not null and p_cliente_id <> v_cliente then raise exception 'DATOS_INVALIDOS'; end if;
    -- Dueño del negocio, guardián de esa sede o el profesional asignado a la cita.
    if not coalesce(public.is_barberia_de(v_negocio) or public.is_guardian_de_sede(r.sede_id) or r.staff_id = v_uid, false) then
      raise exception 'NO_AUTORIZADO';
    end if;
  else
    -- Contacto desde la ficha del cliente (sin reserva): solo dueño o guardián, y el cliente debe ser de ESE negocio.
    if p_negocio_id is null or p_cliente_id is null then raise exception 'DATOS_INVALIDOS'; end if;
    v_negocio := p_negocio_id; v_cliente := p_cliente_id;
    if not coalesce(public.is_barberia_de(v_negocio) or public.is_guardian_de_negocio(v_negocio), false) then
      raise exception 'NO_AUTORIZADO';
    end if;
    if not exists (select 1 from public.reserva x where x.negocio_id = v_negocio and x.cliente_id = v_cliente) then
      raise exception 'CLIENTE_NO_ENCONTRADO';
    end if;
  end if;

  -- Decisión: NO se exige suscripción operativa. Un negocio restringido aún puede «cumplir las citas ya confirmadas» (guardia de la 164), y recordar
  -- una cita al cliente es parte de eso; además este registro no consume saldo ni cuesta nada.

  select estado into v_antes from public.contacto_cliente_manual
   where negocio_id = v_negocio and cliente_id = v_cliente and motivo = p_motivo
     and coalesce(reserva_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_reserva_id, '00000000-0000-0000-0000-000000000000'::uuid)
     and dia = ((now() at time zone 'America/Bogota')::date);

  insert into public.contacto_cliente_manual (negocio_id, reserva_id, cliente_id, motivo, estado, registrado_por)
  values (v_negocio, p_reserva_id, v_cliente, p_motivo, p_estado, v_uid)
  on conflict (negocio_id, cliente_id, motivo, (coalesce(reserva_id, '00000000-0000-0000-0000-000000000000'::uuid)), dia)
  do update set estado = excluded.estado, registrado_por = v_uid, updated_at = now()
  returning id into v_id;

  perform public._auditar('contacto_cliente_manual', v_id, 'CONTACTO_MANUAL_REGISTRADO', v_negocio,
    jsonb_build_object('estado', v_antes),
    jsonb_build_object('estado', p_estado, 'motivo', p_motivo, 'reserva_id', p_reserva_id, 'canal', 'WHATSAPP_MANUAL'), null);
  return v_id;
end $$;
revoke all on function public.whatsapp_manual_registrar_contacto(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.whatsapp_manual_registrar_contacto(uuid, uuid, uuid, text, text) to authenticated, service_role;

-- ── 3. Plantillas editables por negocio ─────────────────────────────────────
create table if not exists public.plantilla_whatsapp_manual (
  negocio_id     uuid not null references public.negocio(id) on delete cascade,
  tipo           text not null check (tipo in ('CONFIRMACION','RECORDATORIO','SOLICITAR_CONFIRMACION','REPROGRAMACION','CANCELACION',
                                                'UBICACION','AGRADECIMIENTO','SEGUIMIENTO','INFORMACION','PERSONALIZADO')),
  cuerpo         text not null check (char_length(btrim(cuerpo)) between 5 and 900),
  actualizado_por uuid references auth.users(id),
  updated_at     timestamptz not null default now(),
  primary key (negocio_id, tipo)
);
comment on table public.plantilla_whatsapp_manual is 'Texto base de los mensajes manuales de WhatsApp por negocio. Si no hay fila, se usa la plantilla por defecto de la aplicación.';
create index if not exists plantilla_manual_usuario_idx on public.plantilla_whatsapp_manual (actualizado_por);

alter table public.plantilla_whatsapp_manual enable row level security;
revoke all on table public.plantilla_whatsapp_manual from public, anon, authenticated;
grant select on table public.plantilla_whatsapp_manual to authenticated;
grant all on table public.plantilla_whatsapp_manual to service_role;

drop policy if exists plantilla_manual_select on public.plantilla_whatsapp_manual;
create policy plantilla_manual_select on public.plantilla_whatsapp_manual for select to authenticated using (public.tiene_acceso_interno(negocio_id));

-- p_cuerpo NULL = restablecer la plantilla por defecto. Solo el dueño del negocio edita.
create or replace function public.whatsapp_manual_guardar_plantilla(p_negocio_id uuid, p_tipo text, p_cuerpo text)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_tipo is null or p_tipo not in ('CONFIRMACION','RECORDATORIO','SOLICITAR_CONFIRMACION','REPROGRAMACION','CANCELACION',
                                       'UBICACION','AGRADECIMIENTO','SEGUIMIENTO','INFORMACION','PERSONALIZADO') then
    raise exception 'DATOS_INVALIDOS';
  end if;
  perform public._exigir_operativo(p_negocio_id);

  if p_cuerpo is null then
    delete from public.plantilla_whatsapp_manual where negocio_id = p_negocio_id and tipo = p_tipo;
  else
    if char_length(btrim(p_cuerpo)) < 5 or char_length(btrim(p_cuerpo)) > 900 then raise exception 'DATOS_INVALIDOS'; end if;
    if exists (select 1 from regexp_matches(p_cuerpo, '\{([a-zA-Z_]+)\}', 'g') m
                where lower(m[1]) <> all (array['cliente','negocio','servicio','fecha','hora','profesional','direccion','mapa'])) then
      raise exception 'VARIABLE_NO_VALIDA';
    end if;
    insert into public.plantilla_whatsapp_manual (negocio_id, tipo, cuerpo, actualizado_por)
    values (p_negocio_id, p_tipo, btrim(p_cuerpo), v_uid)
    on conflict (negocio_id, tipo) do update set cuerpo = excluded.cuerpo, actualizado_por = v_uid, updated_at = now();
  end if;

  perform public._auditar('plantilla_whatsapp_manual', p_negocio_id, case when p_cuerpo is null then 'PLANTILLA_WHATSAPP_RESTABLECIDA' else 'PLANTILLA_WHATSAPP_GUARDADA' end,
    p_negocio_id, null, jsonb_build_object('tipo', p_tipo), null);
end $$;
revoke all on function public.whatsapp_manual_guardar_plantilla(uuid, text, text) from public, anon;
grant execute on function public.whatsapp_manual_guardar_plantilla(uuid, text, text) to authenticated, service_role;
