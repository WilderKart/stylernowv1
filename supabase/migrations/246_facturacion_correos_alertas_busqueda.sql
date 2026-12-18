-- 246 · Facturación electrónica por barbería: preparación automática, correos al cliente, alertas del SuperAdmin y búsqueda con filtros.
--
-- Complementa 243. Todo es aditivo y sin cambios de RLS sobre tablas existentes:
--   1. fe_preparar_automaticas: tras completar el servicio, deja un BORRADOR con los datos fiscales ya guardados del cliente.
--      NUNCA emite: el borrador espera la pantalla de pre-revisión y la confirmación de una persona autorizada (fe_confirmar_emision).
--   2. fe_correo: cola de correos de la factura aceptada al cliente (automático tras la aceptación + reenvíos manuales).
--      Un reenvío NO crea otra factura. Solo se envían documentos ACEPTADOS.
--   3. fe_alerta + configuración: alertas persistentes del SuperAdmin con prioridad, reconocimiento y deduplicación.
--   4. fe_documentos_buscar: historial con filtros combinables, orden y paginación, aislado por negocio.

alter table public.fe_documento add column if not exists origen text not null default 'MANUAL' check (origen in ('MANUAL', 'AUTOMATICA'));
alter table public.fe_config add column if not exists alerta_correos text[] not null default '{}';
alter table public.fe_config add column if not exists alerta_pendiente_horas integer not null default 6 check (alerta_pendiente_horas between 1 and 168);
alter table public.fe_config add column if not exists alerta_cercania_pct numeric(5, 2) not null default 90 check (alerta_cercania_pct between 1 and 100);

-- ═══ 1. Preparación automática (solo servidor) ═══
-- Reutiliza fe_preparar_factura (una sola lógica de totales/IVA/idempotencia): se ejecuta con la identidad del dueño del negocio solo
-- durante la llamada y se restaura la del servicio al terminar. Un fallo en una venta no detiene a las demás.
create or replace function public.fe_preparar_automaticas(p_limite integer default 20)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; v_n integer := 0; v_sub text := coalesce(current_setting('request.jwt.claim.sub', true), ''); v_claims text := coalesce(current_setting('request.jwt.claims', true), '{"role":"service_role"}');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  for r in
    select re.id as reserva_id, n.owner_user_id, f.tipo_persona, f.tipo_documento, f.numero, f.dv, f.razon_social, f.email, f.direccion, f.ciudad
      from public.reserva re
      join public.negocio n on n.id = re.negocio_id
      join public.fe_perfil_tributario p on p.negocio_id = re.negocio_id
      join public.fe_cliente_fiscal f on f.negocio_id = re.negocio_id and f.cliente_id = re.cliente_id
     where re.estado = 'COMPLETADA' and re.hora_inicio > now() - interval '14 days'
       and public._fe_adicional_activo(re.negocio_id)
       and p.estado_habilitacion in ('HABILITACION_PRUEBAS', 'HABILITADO_PRODUCCION')
       and (p.siempre_emitir or p.obligacion_facturar = 'OBLIGADO')
       and not exists (select 1 from public.fe_documento d where d.reserva_id = re.id and d.tipo in ('FACTURA', 'COMPROBANTE_INTERNO'))
       and not exists (select 1 from public.fe_venta_documentacion v where v.reserva_id = re.id and v.estado = 'COMPROBANTE_INTERNO')
     order by re.hora_inicio desc limit greatest(coalesce(p_limite, 20), 1)
  loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.owner_user_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', r.owner_user_id::text, true);
    begin
      perform public.fe_preparar_factura(r.reserva_id, jsonb_strip_nulls(jsonb_build_object(
        'tipo_persona', r.tipo_persona, 'tipo_documento', r.tipo_documento, 'numero', r.numero, 'dv', r.dv,
        'razon_social', r.razon_social, 'email', r.email, 'direccion', r.direccion, 'ciudad', r.ciudad)), false);
      update public.fe_documento set origen = 'AUTOMATICA' where reserva_id = r.reserva_id and tipo = 'FACTURA' and origen = 'MANUAL' and estado = 'BORRADOR';
      v_n := v_n + 1;
    exception when others then
      null;   -- la venta sigue apareciendo en «Ventas sin comprobante decidido» para resolverla a mano
    end;
  end loop;
  perform set_config('request.jwt.claims', v_claims, true);
  perform set_config('request.jwt.claim.sub', v_sub, true);
  return v_n;
end $$;
revoke all on function public.fe_preparar_automaticas(integer) from public, anon, authenticated;
grant execute on function public.fe_preparar_automaticas(integer) to service_role;

-- ═══ 2. Correos de la factura al cliente ═══
create table if not exists public.fe_correo (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.fe_documento(id),
  negocio_id uuid not null references public.negocio(id),
  destinatario text not null check (destinatario ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  tipo text not null check (tipo in ('FACTURA_CLIENTE', 'REENVIO')),
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'ENVIADO', 'FALLIDO')),
  intentos integer not null default 0, ultimo_error text, proveedor_id text,
  solicitado_por uuid, created_at timestamptz not null default now(), enviado_at timestamptz
);
-- Una sola entrega automática por documento (idempotente); los reenvíos son filas aparte.
create unique index if not exists fe_correo_automatico_unico on public.fe_correo (documento_id) where tipo = 'FACTURA_CLIENTE';
create index if not exists fe_correo_pendientes on public.fe_correo (estado, created_at) where estado = 'PENDIENTE';
create index if not exists fe_correo_documento on public.fe_correo (documento_id, created_at desc);
alter table public.fe_correo enable row level security;
revoke all on public.fe_correo from anon, authenticated;
drop policy if exists fe_correo_lectura on public.fe_correo;
create policy fe_correo_lectura on public.fe_correo for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
grant select on public.fe_correo to authenticated;

create or replace function public.fe_correo_encolar_aceptadas()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  insert into public.fe_correo (documento_id, negocio_id, destinatario, tipo)
  select d.id, d.negocio_id, lower(btrim(d.comprador ->> 'email')), 'FACTURA_CLIENTE'
    from public.fe_documento d
   where d.tipo = 'FACTURA' and d.estado = 'ACEPTADA' and d.cufe is not null
     and coalesce(d.comprador ->> 'email', '') ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
  on conflict (documento_id) where tipo = 'FACTURA_CLIENTE' do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.fe_correo_encolar_aceptadas() from public, anon, authenticated;
grant execute on function public.fe_correo_encolar_aceptadas() to service_role;

-- Reenvío manual: nunca crea otro documento, solo otro correo del MISMO documento aceptado (máx. 5 por día y documento).
create or replace function public.fe_correo_reenviar(p_documento_id uuid, p_destinatario text default null)
returns public.fe_correo language plpgsql security definer set search_path = public as $$
declare v_doc public.fe_documento; v_dest text; v_c public.fe_correo;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_doc from public.fe_documento where id = p_documento_id;
  if not found or v_doc.tipo <> 'FACTURA' then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if not public._fe_gestor(v_doc.negocio_id, v_doc.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if v_doc.estado <> 'ACEPTADA' then raise exception 'DOCUMENTO_NO_ACEPTADO'; end if;
  v_dest := lower(btrim(coalesce(nullif(btrim(p_destinatario), ''), v_doc.comprador ->> 'email', '')));
  if v_dest !~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then raise exception 'CORREO_INVALIDO'; end if;
  if (select count(*) from public.fe_correo where documento_id = p_documento_id and created_at > now() - interval '1 day') >= 5 then raise exception 'LIMITE_REENVIOS'; end if;
  insert into public.fe_correo (documento_id, negocio_id, destinatario, tipo, solicitado_por) values (p_documento_id, v_doc.negocio_id, v_dest, 'REENVIO', auth.uid())
  returning * into v_c;
  insert into public.fe_documento_evento (documento_id, negocio_id, evento, actor_id, detalle) values (p_documento_id, v_doc.negocio_id, 'REENVIO_SOLICITADO', auth.uid(), jsonb_build_object('destinatario', v_dest));
  return v_c;
end $$;
revoke all on function public.fe_correo_reenviar(uuid, text) from public, anon;
grant execute on function public.fe_correo_reenviar(uuid, text) to authenticated;

create or replace function public.fe_correo_tomar(p_limite integer default 10)
returns table (correo_id uuid) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  return query
    with c as (select x.id from public.fe_correo x where x.estado = 'PENDIENTE' and x.intentos < 5 order by x.created_at limit greatest(p_limite, 1) for update skip locked)
    update public.fe_correo x set intentos = x.intentos + 1 from c where x.id = c.id returning x.id;
end $$;
revoke all on function public.fe_correo_tomar(integer) from public, anon, authenticated;
grant execute on function public.fe_correo_tomar(integer) to service_role;

create or replace function public.fe_correo_resultado(p_correo_id uuid, p_ok boolean, p_proveedor_id text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v public.fe_correo;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  select * into v from public.fe_correo where id = p_correo_id for update;
  if not found then raise exception 'CORREO_NO_ENCONTRADO'; end if;
  if v.estado = 'ENVIADO' then return; end if;
  update public.fe_correo set estado = case when p_ok then 'ENVIADO' when intentos >= 5 then 'FALLIDO' else 'PENDIENTE' end,
         proveedor_id = coalesce(p_proveedor_id, proveedor_id), ultimo_error = case when p_ok then null else left(p_error, 300) end,
         enviado_at = case when p_ok then now() else enviado_at end where id = p_correo_id;
  insert into public.fe_documento_evento (documento_id, negocio_id, evento, detalle)
  values (v.documento_id, v.negocio_id, case when p_ok then 'CORREO_ENVIADO' else 'CORREO_FALLO' end, jsonb_build_object('destinatario', v.destinatario, 'tipo', v.tipo, 'error', left(p_error, 200)));
end $$;
revoke all on function public.fe_correo_resultado(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.fe_correo_resultado(uuid, boolean, text, text) to service_role;

-- ═══ 3. Alertas del SuperAdmin ═══
create table if not exists public.fe_alerta (
  id uuid primary key default gen_random_uuid(),
  tipo text not null, severidad text not null check (severidad in ('INFO', 'AVISO', 'CRITICA')),
  titulo text not null, detalle jsonb not null default '{}'::jsonb, clave text not null, negocio_id uuid references public.negocio(id),
  estado text not null default 'ABIERTA' check (estado in ('ABIERTA', 'RECONOCIDA', 'RESUELTA')),
  ocurrencias integer not null default 1, primera_vez timestamptz not null default now(), ultima_vez timestamptz not null default now(),
  reconocida_por uuid, reconocida_at timestamptz, resuelta_at timestamptz, notificada_at timestamptz
);
-- Deduplicación: una sola alerta viva por clave; si el problema reaparece cuando estaba resuelta, nace otra.
create unique index if not exists fe_alerta_clave_viva on public.fe_alerta (clave) where estado <> 'RESUELTA';
create index if not exists fe_alerta_listado on public.fe_alerta (estado, severidad, ultima_vez desc);
alter table public.fe_alerta enable row level security;
revoke all on public.fe_alerta from anon, authenticated;
drop policy if exists fe_alerta_lectura on public.fe_alerta;
create policy fe_alerta_lectura on public.fe_alerta for select to authenticated using (coalesce(public.is_supersu(), false));
grant select on public.fe_alerta to authenticated;

create or replace function public.fe_alerta_emitir(p_tipo text, p_severidad text, p_titulo text, p_detalle jsonb, p_clave text, p_negocio uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_alerta set ocurrencias = ocurrencias + 1, ultima_vez = now(), detalle = coalesce(p_detalle, detalle), titulo = p_titulo,
         severidad = case when p_severidad = 'CRITICA' or severidad = 'CRITICA' then 'CRITICA' else p_severidad end
   where clave = p_clave and estado <> 'RESUELTA' returning id into v_id;
  if v_id is null then
    insert into public.fe_alerta (tipo, severidad, titulo, detalle, clave, negocio_id) values (p_tipo, p_severidad, p_titulo, coalesce(p_detalle, '{}'::jsonb), p_clave, p_negocio)
    on conflict (clave) where estado <> 'RESUELTA' do update set ocurrencias = public.fe_alerta.ocurrencias + 1, ultima_vez = now()
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.fe_alerta_emitir(text, text, text, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.fe_alerta_emitir(text, text, text, jsonb, text, uuid) to service_role;

create or replace function public.fe_alerta_reconocer(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_alerta set estado = 'RECONOCIDA', reconocida_por = auth.uid(), reconocida_at = now() where id = p_id and estado = 'ABIERTA';
end $$;
revoke all on function public.fe_alerta_reconocer(uuid) from public, anon;
grant execute on function public.fe_alerta_reconocer(uuid) to authenticated;

create or replace function public.fe_alerta_resolver(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_alerta set estado = 'RESUELTA', resuelta_at = now(), reconocida_por = coalesce(reconocida_por, auth.uid()) where id = p_id and estado <> 'RESUELTA';
end $$;
revoke all on function public.fe_alerta_resolver(uuid) from public, anon;
grant execute on function public.fe_alerta_resolver(uuid) to authenticated;

create or replace function public.fe_alertas_config_guardar(p_correos text[], p_pendiente_horas integer, p_cercania_pct numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  foreach v in array coalesce(p_correos, '{}') loop
    if v !~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then raise exception 'CORREO_INVALIDO'; end if;
  end loop;
  if cardinality(coalesce(p_correos, '{}')) > 10 then raise exception 'DEMASIADOS_DESTINATARIOS'; end if;
  update public.fe_config set alerta_correos = coalesce(p_correos, '{}'), alerta_pendiente_horas = p_pendiente_horas, alerta_cercania_pct = p_cercania_pct,
         updated_at = now(), updated_by = auth.uid() where id;
end $$;
revoke all on function public.fe_alertas_config_guardar(text[], integer, numeric) from public, anon;
grant execute on function public.fe_alertas_config_guardar(text[], integer, numeric) to authenticated;

-- Evalúa las condiciones y emite/actualiza alertas (el worker lo llama). Las condiciones que ya no ocurren se marcan resueltas.
create or replace function public.fe_alertas_evaluar()
returns integer language plpgsql security definer set search_path = public as $$
declare v_cfg public.fe_config; r record; v_n integer := 0; v_tope integer; v_total integer; v_ini timestamptz; v_fin timestamptz; v_vivas text[] := '{}'; v_clave text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  select * into v_cfg from public.fe_config where id;
  v_ini := make_timestamptz(extract(year from now() at time zone 'America/Bogota')::int, extract(month from now() at time zone 'America/Bogota')::int, 1, 0, 0, 0, 'America/Bogota');
  v_fin := v_ini + interval '1 month';

  for r in select d.negocio_id, count(*) n from public.fe_documento d where d.tipo = 'FACTURA' and d.estado = 'RECHAZADA' and d.updated_at > now() - interval '3 days' group by 1 loop
    v_clave := 'RECHAZADOS:' || r.negocio_id; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('DOCUMENTOS_RECHAZADOS', 'AVISO', r.n || ' factura(s) rechazada(s) por la DIAN en los últimos 3 días', jsonb_build_object('cantidad', r.n), v_clave, r.negocio_id); v_n := v_n + 1;
  end loop;
  for r in select d.negocio_id, count(*) n from public.fe_documento d where d.tipo = 'FACTURA' and d.estado = 'ERROR_TECNICO' group by 1 loop
    v_clave := 'ERROR_TECNICO:' || r.negocio_id; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('ERROR_PROCESAMIENTO', 'CRITICA', r.n || ' factura(s) con error técnico de procesamiento', jsonb_build_object('cantidad', r.n), v_clave, r.negocio_id); v_n := v_n + 1;
  end loop;
  for r in select d.negocio_id, count(*) n, min(d.updated_at) desde from public.fe_documento d
            where d.tipo = 'FACTURA' and d.estado in ('EN_COLA', 'ENVIANDO', 'EN_VALIDACION') and d.updated_at < now() - make_interval(hours => v_cfg.alerta_pendiente_horas) group by 1 loop
    v_clave := 'PENDIENTES:' || r.negocio_id; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('DOCUMENTOS_PENDIENTES', 'AVISO', r.n || ' factura(s) sin resolver hace más de ' || v_cfg.alerta_pendiente_horas || ' h', jsonb_build_object('cantidad', r.n, 'desde', r.desde), v_clave, r.negocio_id); v_n := v_n + 1;
  end loop;
  for r in select c.negocio_id, count(*) n from public.fe_correo c where c.estado = 'FALLIDO' and c.created_at > now() - interval '7 days' group by 1 loop
    v_clave := 'CORREO_FALLIDO:' || r.negocio_id; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('CORREO_FALLIDO', 'AVISO', r.n || ' correo(s) de factura no pudieron entregarse', jsonb_build_object('cantidad', r.n), v_clave, r.negocio_id); v_n := v_n + 1;
  end loop;
  -- Cercanía a un cambio de rango de tarifa de KIAI (consumo global del mes) y al umbral configurado.
  select count(*) into v_total from public.fe_documento d where d.tipo = 'FACTURA' and d.estado = 'ACEPTADA' and coalesce(d.aceptada_at, d.updated_at) >= v_ini and coalesce(d.aceptada_at, d.updated_at) < v_fin;
  select min(t.desde_docs) into v_tope from public.fe_tarifa_kiai t where t.desde_docs > v_total;
  if v_tope is not null and v_total >= floor(v_tope * v_cfg.alerta_cercania_pct / 100) then
    v_clave := 'CERCANIA_RANGO:' || v_tope; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('CERCANIA_RANGO_TARIFA', 'AVISO', 'El consumo del mes (' || v_total || ') se acerca al siguiente rango de KIAI (' || v_tope || ')', jsonb_build_object('consumo', v_total, 'siguiente_rango', v_tope), v_clave); v_n := v_n + 1;
  end if;
  if v_total >= v_cfg.alerta_docs_mes then
    v_clave := 'UMBRAL_MES'; v_vivas := v_vivas || v_clave;
    perform public.fe_alerta_emitir('CONSUMO_ALTO', 'AVISO', 'El consumo del mes (' || v_total || ') alcanzó el umbral configurado (' || v_cfg.alerta_docs_mes || ')', jsonb_build_object('consumo', v_total), v_clave); v_n := v_n + 1;
  end if;
  -- Lo que ya no ocurre se resuelve (solo las alertas generadas por esta evaluación; las de credenciales/comunicación las resuelve una persona).
  update public.fe_alerta set estado = 'RESUELTA', resuelta_at = now()
   where estado <> 'RESUELTA' and tipo in ('DOCUMENTOS_RECHAZADOS', 'ERROR_PROCESAMIENTO', 'DOCUMENTOS_PENDIENTES', 'CORREO_FALLIDO', 'CERCANIA_RANGO_TARIFA', 'CONSUMO_ALTO')
     and not (clave = any (v_vivas));
  return v_n;
end $$;
revoke all on function public.fe_alertas_evaluar() from public, anon, authenticated;
grant execute on function public.fe_alertas_evaluar() to service_role;

-- Alertas aún no avisadas por correo (AVISO/CRITICA) y su marca de envío.
create or replace function public.fe_alertas_por_notificar()
returns table (id uuid, tipo text, severidad text, titulo text, ocurrencias integer, negocio text) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  return query select a.id, a.tipo, a.severidad, a.titulo, a.ocurrencias, n.nombre from public.fe_alerta a left join public.negocio n on n.id = a.negocio_id
   where a.estado = 'ABIERTA' and a.notificada_at is null and a.severidad in ('AVISO', 'CRITICA') order by a.severidad desc, a.primera_vez;
end $$;
revoke all on function public.fe_alertas_por_notificar() from public, anon, authenticated;
grant execute on function public.fe_alertas_por_notificar() to service_role;

create or replace function public.fe_alertas_marcar_notificadas(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_alerta set notificada_at = now() where id = any (p_ids);
end $$;
revoke all on function public.fe_alertas_marcar_notificadas(uuid[]) from public, anon, authenticated;
grant execute on function public.fe_alertas_marcar_notificadas(uuid[]) to service_role;

-- ═══ 4. Historial con filtros combinables, orden y paginación ═══
-- Filtros (jsonb, todos opcionales): desde, hasta (fecha), estado, tipo, numero, cufe, cliente (nombre o identificación), sede_id,
-- profesional_id, medio_pago. El aislamiento por negocio lo impone la función (no el navegador).
create or replace function public.fe_documentos_buscar(p_negocio_id uuid, p_filtros jsonb default '{}'::jsonb, p_pagina integer default 1, p_tam integer default 25,
  p_orden text default 'fecha', p_dir text default 'desc')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_f jsonb := coalesce(p_filtros, '{}'::jsonb); v_tam integer := least(greatest(coalesce(p_tam, 25), 1), 500);
        v_off integer := (greatest(coalesce(p_pagina, 1), 1) - 1) * least(greatest(coalesce(p_tam, 25), 1), 500);
        v_cli text := nullif(btrim(v_f ->> 'cliente'), ''); v_res jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not (public._fe_gestor(p_negocio_id) or coalesce(public.is_supersu(), false)) then raise exception 'NO_AUTORIZADO'; end if;
  with f as (
    select d.* from public.fe_documento d join public.reserva r on r.id = d.reserva_id
     where d.negocio_id = p_negocio_id
       and (v_f ->> 'desde' is null or d.created_at >= (v_f ->> 'desde')::date::timestamptz)
       and (v_f ->> 'hasta' is null or d.created_at < ((v_f ->> 'hasta')::date + 1)::timestamptz)
       and (v_f ->> 'estado' is null or d.estado = v_f ->> 'estado')
       and (v_f ->> 'tipo' is null or d.tipo = v_f ->> 'tipo')
       and (v_f ->> 'numero' is null or coalesce(d.prefijo || d.consecutivo::text, d.numero_interno::text, '') ilike '%' || (v_f ->> 'numero') || '%')
       and (v_f ->> 'cufe' is null or d.cufe ilike '%' || (v_f ->> 'cufe') || '%')
       and (v_cli is null or coalesce(d.comprador ->> 'razon_social', '') ilike '%' || v_cli || '%' or coalesce(d.comprador ->> 'numero', '') ilike '%' || v_cli || '%')
       and (v_f ->> 'sede_id' is null or d.sede_id = (v_f ->> 'sede_id')::uuid)
       and (v_f ->> 'profesional_id' is null or r.staff_id = (v_f ->> 'profesional_id')::uuid)
       and (v_f ->> 'medio_pago' is null or exists (select 1 from jsonb_array_elements(d.medios_pago) m where m ->> 'medio' = v_f ->> 'medio_pago'))
  ), pagina as (
    select f.*, row_number() over (order by
        case when p_orden = 'fecha' and p_dir = 'asc' then f.created_at end asc, case when p_orden = 'fecha' and coalesce(p_dir, 'desc') <> 'asc' then f.created_at end desc,
        case when p_orden = 'total' and p_dir = 'asc' then (f.totales ->> 'total')::numeric end asc, case when p_orden = 'total' and coalesce(p_dir, 'desc') <> 'asc' then (f.totales ->> 'total')::numeric end desc,
        case when p_orden = 'estado' then f.estado end, f.created_at desc) rn
      from f order by rn limit v_tam offset v_off
  )
  select jsonb_build_object('total', (select count(*) from f), 'pagina', greatest(coalesce(p_pagina, 1), 1), 'tam', v_tam,
    'filas', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'tipo', d.tipo, 'estado', d.estado, 'prefijo', d.prefijo, 'consecutivo', d.consecutivo,
        'numero_interno', d.numero_interno, 'cufe', d.cufe, 'motivo_rechazo', d.motivo_rechazo, 'totales', d.totales, 'comprador', d.comprador - 'direccion',
        'created_at', d.created_at, 'aceptada_at', d.aceptada_at, 'reserva_id', d.reserva_id, 'sede_id', d.sede_id, 'origen', d.origen, 'medios_pago', d.medios_pago,
        'correo', (select jsonb_build_object('estado', c.estado, 'enviado_at', c.enviado_at, 'destinatario', c.destinatario) from public.fe_correo c where c.documento_id = d.id order by c.created_at desc limit 1)) order by d.rn)
      from pagina d), '[]'::jsonb)) into v_res;
  return v_res;
end $$;
revoke all on function public.fe_documentos_buscar(uuid, jsonb, integer, integer, text, text) from public, anon;
grant execute on function public.fe_documentos_buscar(uuid, jsonb, integer, integer, text, text) to authenticated;
