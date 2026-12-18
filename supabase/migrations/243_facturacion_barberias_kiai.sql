-- 243 · Facturación electrónica POR BARBERÍA con KIAI (modelo multiempresa) — SOLO LOCAL / SANDBOX; no aplicar en producción sin aprobación
--
-- Diseño (separado del motor que factura las suscripciones de TAWILSTACK, migraciones 219-221):
--   · Cada barbería es un emisor independiente (fe_perfil_tributario): su NIT, su resolución y numeración, su ambiente. Nunca el NIT de TAWILSTACK.
--   · Decisión por venta: factura electrónica o comprobante interno. El comprobante interno SOLO se permite si el perfil declara
--     «no obligado» con fuente y el comercio no pidió «emitir siempre»; en cualquier otro caso (obligado o indeterminado) se bloquea en el servidor.
--   · Comprobante interno: documento local con consecutivo propio, leyenda obligatoria, sin CUFE ni QR. No se transmite ni cuenta como consumo KIAI.
--   · Factura: borrador → confirmación explícita → cola → envío por el servidor a KIAI → validación. «Aceptada» solo cuando el servidor lo registra
--     tras consultar a KIAI; nunca por la respuesta inicial. Una sola factura por venta (índice único) y clave de idempotencia estable.
--   · Adicional «StylerNow Facturación Electrónica» ($109.900/mes): estados propios; se activa solo con pago confirmado (función solo de servicio).
--     El enlace con la pasarela Bold queda PENDIENTE a propósito: exige extender aplicar_evento_pago y la cola fiscal 219-221 (flujo de cobro del plan).
--   · Devoluciones: ajusta comisiones en proporción (conserva la original) y prepara —no emite— la nota crédito si hay factura aceptada.
--   · Consumo KIAI para el superadministrador: solo facturas aceptadas (según propuesta), sin comprobantes internos ni POS electrónico.
-- Depende de: 240 (devoluciones, _plan_incluye). Reversión: 243_facturacion_barberias_kiai_REVERSION.sql.txt

-- ═══ 1. Configuración de la plataforma y tarifa KIAI (de la propuesta; a confirmar con KIAI) ═══
create table if not exists public.fe_config (
  id boolean primary key default true check (id),
  produccion_permitida boolean not null default false,          -- interruptor: nadie puede habilitar producción mientras sea false
  cuenta_notas_credito boolean not null default false,          -- pendiente de confirmar con KIAI si las notas crédito cuestan
  regla_rango text not null default 'TODOS_LOS_DOCUMENTOS' check (regla_rango in ('TODOS_LOS_DOCUMENTOS', 'TRAMOS')),
  integracion_unica numeric(12, 2) not null default 100000,
  alerta_docs_mes integer not null default 5000,
  alerta_margen_pct numeric(5, 2) not null default 30,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.fe_config (id) values (true) on conflict (id) do nothing;

create table if not exists public.fe_tarifa_kiai (
  desde_docs integer primary key,
  hasta_docs integer not null,
  valor_unitario numeric(8, 2) not null check (valor_unitario > 0),
  check (hasta_docs >= desde_docs)
);
insert into public.fe_tarifa_kiai (desde_docs, hasta_docs, valor_unitario) values
  (1, 1000, 50), (1001, 10000, 45), (10001, 20000, 40), (20001, 30000, 35),
  (30001, 40000, 32), (40001, 50000, 30), (50001, 100000, 28), (100001, 300000, 25)
on conflict (desde_docs) do nothing;

create or replace function public.fe_tarifa_unitaria(p_docs integer)
returns numeric language sql stable set search_path = public as $$
  select coalesce((select valor_unitario from public.fe_tarifa_kiai where p_docs between desde_docs and hasta_docs),
                  case when p_docs > 300000 then (select valor_unitario from public.fe_tarifa_kiai order by desde_docs desc limit 1) else 0 end);
$$;

-- ═══ 2. Perfil tributario por barbería (emisor) ═══
create table if not exists public.fe_perfil_tributario (
  negocio_id uuid primary key references public.negocio(id) on delete cascade,
  nit text, dv text, razon_social text,
  tipo_identificacion text check (tipo_identificacion in ('NIT', 'CC', 'CE', 'PASAPORTE')),
  responsabilidades text[] not null default '{}',
  direccion text, ciudad text, email text, telefono text,
  rut_cargado boolean not null default false,
  responsable_iva boolean not null default false,
  tarifa_iva numeric(5, 2) not null default 19 check (tarifa_iva between 0 and 100),
  precios_incluyen_iva boolean not null default true,
  -- Obligación de facturar: declarada por el comercio, con fuente y responsable. Nunca inferida por tamaño, barrio o régimen.
  obligacion_facturar text not null default 'INDETERMINADA' check (obligacion_facturar in ('OBLIGADO', 'NO_OBLIGADO', 'INDETERMINADA')),
  obligacion_fuente text, obligacion_declarada_por uuid, obligacion_declarada_at timestamptz,
  siempre_emitir boolean not null default false,
  -- Habilitación con KIAI (la fija el servicio, no el dueño).
  estado_habilitacion text not null default 'SIN_CONFIGURAR'
    check (estado_habilitacion in ('SIN_CONFIGURAR', 'INCOMPLETO', 'PENDIENTE_AUTORIZACION', 'HABILITACION_PRUEBAS', 'HABILITADO_PRODUCCION', 'SUSPENDIDO', 'ERROR')),
  ambiente text not null default 'SANDBOX' check (ambiente in ('SANDBOX', 'PRODUCCION')),
  kiai_suscriptor_id uuid, kiai_sede_id uuid, kiai_test_set_id text,
  prefijo text, resolucion_numero text, rango_desde bigint, rango_hasta bigint, consecutivo_actual bigint,
  configurado_por uuid, configurado_at timestamptz,
  updated_at timestamptz not null default now(),
  check (ambiente = 'SANDBOX' or estado_habilitacion = 'HABILITADO_PRODUCCION')
);
create table if not exists public.fe_perfil_historial (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  actor_id uuid, accion text not null, detalle jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists fe_perfil_historial_negocio on public.fe_perfil_historial (negocio_id, created_at desc);

-- ═══ 3. Adicional contratable ═══
create table if not exists public.fe_adicional (
  negocio_id uuid primary key references public.negocio(id) on delete cascade,
  estado text not null default 'NO_CONTRATADO'
    check (estado in ('NO_CONTRATADO', 'PENDIENTE_PAGO', 'ACTIVO', 'PAGO_VENCIDO', 'SUSPENDIDO', 'CANCELADO')),
  precio_mensual numeric(12, 2), activo_desde timestamptz, activo_hasta timestamptz,
  motivo text, updated_at timestamptz not null default now()
);
create table if not exists public.fe_adicional_pago (
  referencia text primary key,                       -- un pago confirmado no se acredita dos veces
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  monto numeric(12, 2) not null, created_at timestamptz not null default now()
);

-- ═══ 4. Datos fiscales de clientes (solo si el usuario lo autoriza; el CRM no guarda identificación) ═══
create table if not exists public.fe_cliente_fiscal (
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  cliente_id uuid not null,
  tipo_persona text not null default 'NATURAL' check (tipo_persona in ('NATURAL', 'JURIDICA')),
  tipo_documento text not null check (tipo_documento in ('NIT', 'CC', 'CE', 'PASAPORTE', 'PPT')),
  numero text not null, dv text, razon_social text not null, email text not null, direccion text, ciudad text,
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (negocio_id, cliente_id)
);

-- ═══ 5. Documentos: factura, nota crédito (preparada) y comprobante interno ═══
create table if not exists public.fe_comprobante_secuencia (
  negocio_id uuid primary key references public.negocio(id) on delete cascade, ultimo bigint not null default 0
);
create table if not exists public.fe_venta_documentacion (
  reserva_id uuid primary key references public.reserva(id),
  negocio_id uuid not null references public.negocio(id) on delete cascade,
  estado text not null default 'PENDIENTE_DECISION' check (estado in ('PENDIENTE_DECISION', 'FACTURA', 'COMPROBANTE_INTERNO')),
  modal_mostrado_at timestamptz, decidido_por uuid, decidido_at timestamptz, motivo text
);
create table if not exists public.fe_documento (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocio(id),
  sede_id uuid not null references public.sede(id),
  reserva_id uuid not null references public.reserva(id),
  tipo text not null check (tipo in ('FACTURA', 'NOTA_CREDITO', 'COMPROBANTE_INTERNO')),
  estado text not null check (estado in ('GENERADO', 'BORRADOR', 'PREPARADA', 'EN_COLA', 'ENVIANDO', 'EN_VALIDACION', 'ACEPTADA', 'RECHAZADA', 'ERROR_TECNICO')),
  documento_origen_id uuid references public.fe_documento(id),
  devolucion_id uuid references public.venta_devolucion(id),
  numero_interno bigint,                                   -- solo comprobantes internos (independiente de la numeración fiscal)
  prefijo text, consecutivo bigint,                        -- solo documentos fiscales
  ambiente text not null default 'SANDBOX' check (ambiente in ('SANDBOX', 'PRODUCCION')),
  clave_idempotencia uuid not null default gen_random_uuid(),
  comprador jsonb, lineas jsonb not null default '[]'::jsonb, totales jsonb not null default '{}'::jsonb,
  medios_pago jsonb not null default '[]'::jsonb, propina numeric(12, 2) not null default 0, notas text,
  cufe text, kiai_doce_id uuid, motivo_rechazo text, intentos integer not null default 0,
  decidido_por uuid, decidido_at timestamptz, enviado_at timestamptz, aceptada_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((tipo = 'COMPROBANTE_INTERNO') = (estado = 'GENERADO')),
  check (tipo <> 'COMPROBANTE_INTERNO' or (numero_interno is not null and cufe is null and kiai_doce_id is null))
);
-- Una sola factura O comprobante interno por venta: base contra doble clic y solicitudes simultáneas.
create unique index if not exists fe_documento_uno_por_venta on public.fe_documento (reserva_id) where tipo in ('FACTURA', 'COMPROBANTE_INTERNO');
create unique index if not exists fe_documento_una_nc_por_devolucion on public.fe_documento (devolucion_id) where tipo = 'NOTA_CREDITO';
create unique index if not exists fe_documento_numero_interno on public.fe_documento (negocio_id, numero_interno) where numero_interno is not null;
create unique index if not exists fe_documento_consecutivo on public.fe_documento (negocio_id, prefijo, consecutivo) where tipo = 'FACTURA' and consecutivo is not null;
create index if not exists fe_documento_negocio_fecha on public.fe_documento (negocio_id, created_at desc);
create index if not exists fe_documento_cufe on public.fe_documento (cufe) where cufe is not null;
create index if not exists fe_documento_pendientes on public.fe_documento (estado) where estado in ('EN_COLA', 'ENVIANDO', 'EN_VALIDACION');

create table if not exists public.fe_documento_evento (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.fe_documento(id),
  negocio_id uuid not null references public.negocio(id),
  evento text not null, estado_resultante text, actor_id uuid,
  evento_externo_id text,                                   -- id del evento de KIAI (webhooks/consultas): evita duplicados
  detalle jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create unique index if not exists fe_documento_evento_externo on public.fe_documento_evento (documento_id, evento_externo_id) where evento_externo_id is not null;
create index if not exists fe_documento_evento_doc on public.fe_documento_evento (documento_id, created_at);

-- Peticiones/respuestas crudas de KIAI: solo el superadministrador y el servicio (contienen datos del comprador).
create table if not exists public.fe_documento_payload (
  documento_id uuid primary key references public.fe_documento(id),
  negocio_id uuid not null references public.negocio(id),
  peticion jsonb, respuesta jsonb, representacion_b64 text, updated_at timestamptz not null default now()
);

create table if not exists public.fe_consumo_conciliacion (
  anio integer not null, mes integer not null check (mes between 1 and 12),
  documentos_kiai integer not null, valor_facturado numeric(14, 2) not null, notas text,
  registrado_por uuid, created_at timestamptz not null default now(),
  primary key (anio, mes)
);

-- ═══ 6. Seguridad: lectura por RLS, escritura solo por funciones ═══
do $$
declare t text;
begin
  foreach t in array array['fe_config', 'fe_tarifa_kiai', 'fe_perfil_tributario', 'fe_perfil_historial', 'fe_adicional', 'fe_adicional_pago', 'fe_cliente_fiscal',
                           'fe_comprobante_secuencia', 'fe_venta_documentacion', 'fe_documento', 'fe_documento_evento', 'fe_documento_payload', 'fe_consumo_conciliacion'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

create or replace function public._fe_gestor(p_negocio uuid, p_sede uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_barberia_de(p_negocio), false)
      or (p_sede is not null and coalesce(public.is_guardian_de_sede(p_sede), false)
          and exists (select 1 from public.sede s where s.id = p_sede and s.negocio_id = p_negocio));
$$;
revoke all on function public._fe_gestor(uuid, uuid) from public, anon;
grant execute on function public._fe_gestor(uuid, uuid) to authenticated, service_role;

drop policy if exists fe_perfil_lectura on public.fe_perfil_tributario;
create policy fe_perfil_lectura on public.fe_perfil_tributario for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_perfil_hist_lectura on public.fe_perfil_historial;
create policy fe_perfil_hist_lectura on public.fe_perfil_historial for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_adicional_lectura on public.fe_adicional;
create policy fe_adicional_lectura on public.fe_adicional for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_cliente_fiscal_lectura on public.fe_cliente_fiscal;
create policy fe_cliente_fiscal_lectura on public.fe_cliente_fiscal for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_venta_doc_lectura on public.fe_venta_documentacion;
create policy fe_venta_doc_lectura on public.fe_venta_documentacion for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_documento_lectura on public.fe_documento;
create policy fe_documento_lectura on public.fe_documento for select to authenticated using (public._fe_gestor(negocio_id, sede_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_documento_evento_lectura on public.fe_documento_evento;
create policy fe_documento_evento_lectura on public.fe_documento_evento for select to authenticated using (public._fe_gestor(negocio_id) or coalesce(public.is_supersu(), false));
drop policy if exists fe_payload_lectura on public.fe_documento_payload;
create policy fe_payload_lectura on public.fe_documento_payload for select to authenticated using (coalesce(public.is_supersu(), false));
drop policy if exists fe_config_lectura on public.fe_config;
create policy fe_config_lectura on public.fe_config for select to authenticated using (coalesce(public.is_supersu(), false));
drop policy if exists fe_tarifa_lectura on public.fe_tarifa_kiai;
create policy fe_tarifa_lectura on public.fe_tarifa_kiai for select to authenticated using (coalesce(public.is_supersu(), false));
drop policy if exists fe_conciliacion_lectura on public.fe_consumo_conciliacion;
create policy fe_conciliacion_lectura on public.fe_consumo_conciliacion for select to authenticated using (coalesce(public.is_supersu(), false));
grant select on public.fe_perfil_tributario, public.fe_perfil_historial, public.fe_adicional, public.fe_cliente_fiscal, public.fe_venta_documentacion,
  public.fe_documento, public.fe_documento_evento, public.fe_documento_payload, public.fe_config, public.fe_tarifa_kiai, public.fe_consumo_conciliacion to authenticated;

-- Los documentos fiscales y comprobantes no se editan ni se borran por fuera de las funciones de este módulo.
create or replace function public._fe_documento_inmutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'FE_DOCUMENTO_NO_SE_BORRA'; end if;
  if old.tipo = 'COMPROBANTE_INTERNO' then raise exception 'FE_COMPROBANTE_INMUTABLE'; end if;
  if old.estado = 'ACEPTADA' and (new.estado <> 'ACEPTADA' or new.cufe is distinct from old.cufe or new.lineas is distinct from old.lineas
     or new.totales is distinct from old.totales or new.comprador is distinct from old.comprador) then raise exception 'FE_ACEPTADA_INMUTABLE'; end if;
  return new;
end $$;
drop trigger if exists trg_fe_documento_inmutable on public.fe_documento;
create trigger trg_fe_documento_inmutable before update or delete on public.fe_documento for each row execute function public._fe_documento_inmutable();

-- ═══ 7. Perfil tributario: declarar datos y obligación ═══
create or replace function public.fe_perfil_guardar(p_negocio_id uuid, p_datos jsonb)
returns public.fe_perfil_tributario language plpgsql security definer set search_path = public as $$
declare
  v public.fe_perfil_tributario;
  v_antes public.fe_perfil_tributario;
  v_obl text := coalesce(p_datos ->> 'obligacion_facturar', 'INDETERMINADA');
  v_fuente text := nullif(btrim(coalesce(p_datos ->> 'obligacion_fuente', '')), '');
  v_completo boolean;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if v_obl not in ('OBLIGADO', 'NO_OBLIGADO', 'INDETERMINADA') then raise exception 'OBLIGACION_INVALIDA'; end if;
  -- Declarar «no obligado» exige fuente: no se puede usar como un atajo para evitar facturar.
  if v_obl = 'NO_OBLIGADO' and (v_fuente is null or length(v_fuente) < 8) then raise exception 'OBLIGACION_FUENTE_REQUERIDA'; end if;
  if (p_datos ->> 'nit') is not null and (p_datos ->> 'nit') !~ '^[0-9]{5,12}$' then raise exception 'NIT_INVALIDO'; end if;
  if (p_datos ->> 'email') is not null and (p_datos ->> 'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'CORREO_INVALIDO'; end if;
  if (p_datos ->> 'tarifa_iva') is not null and ((p_datos ->> 'tarifa_iva') !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' or (p_datos ->> 'tarifa_iva')::numeric > 100) then raise exception 'TARIFA_IVA_INVALIDA'; end if;

  select * into v_antes from public.fe_perfil_tributario where negocio_id = p_negocio_id;
  insert into public.fe_perfil_tributario (negocio_id, nit, dv, razon_social, tipo_identificacion, responsabilidades, direccion, ciudad, email, telefono,
      rut_cargado, responsable_iva, tarifa_iva, precios_incluyen_iva, obligacion_facturar, obligacion_fuente, obligacion_declarada_por, obligacion_declarada_at,
      siempre_emitir, configurado_por, configurado_at)
  values (p_negocio_id, p_datos ->> 'nit', p_datos ->> 'dv', nullif(btrim(p_datos ->> 'razon_social'), ''), nullif(p_datos ->> 'tipo_identificacion', ''),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_datos -> 'responsabilidades', '[]'::jsonb))), '{}'),
      p_datos ->> 'direccion', p_datos ->> 'ciudad', p_datos ->> 'email', p_datos ->> 'telefono',
      coalesce((p_datos ->> 'rut_cargado')::boolean, false), coalesce((p_datos ->> 'responsable_iva')::boolean, false),
      coalesce((p_datos ->> 'tarifa_iva')::numeric, 19), coalesce((p_datos ->> 'precios_incluyen_iva')::boolean, true),
      v_obl, v_fuente, case when v_obl <> 'INDETERMINADA' then auth.uid() end, case when v_obl <> 'INDETERMINADA' then now() end,
      coalesce((p_datos ->> 'siempre_emitir')::boolean, false), auth.uid(), now())
  on conflict (negocio_id) do update set
      nit = excluded.nit, dv = excluded.dv, razon_social = excluded.razon_social, tipo_identificacion = excluded.tipo_identificacion,
      responsabilidades = excluded.responsabilidades, direccion = excluded.direccion, ciudad = excluded.ciudad, email = excluded.email, telefono = excluded.telefono,
      rut_cargado = excluded.rut_cargado, responsable_iva = excluded.responsable_iva, tarifa_iva = excluded.tarifa_iva, precios_incluyen_iva = excluded.precios_incluyen_iva,
      obligacion_facturar = excluded.obligacion_facturar, obligacion_fuente = excluded.obligacion_fuente,
      obligacion_declarada_por = case when excluded.obligacion_facturar <> 'INDETERMINADA' then auth.uid() else null end,
      obligacion_declarada_at = case when excluded.obligacion_facturar <> 'INDETERMINADA' then now() else null end,
      siempre_emitir = excluded.siempre_emitir, configurado_por = auth.uid(), configurado_at = now(), updated_at = now()
  returning * into v;

  v_completo := v.nit is not null and v.razon_social is not null and v.tipo_identificacion is not null and v.direccion is not null and v.ciudad is not null
                and v.email is not null and array_length(v.responsabilidades, 1) > 0 and v.rut_cargado;
  update public.fe_perfil_tributario set estado_habilitacion = case
      when not v_completo then 'INCOMPLETO'
      when v.estado_habilitacion in ('SIN_CONFIGURAR', 'INCOMPLETO') then 'PENDIENTE_AUTORIZACION'
      else v.estado_habilitacion end
    where negocio_id = p_negocio_id returning * into v;

  insert into public.fe_perfil_historial (negocio_id, actor_id, accion, detalle)
  values (p_negocio_id, auth.uid(), case when v_antes.negocio_id is null then 'PERFIL_CREADO' else 'PERFIL_ACTUALIZADO' end,
          jsonb_build_object('obligacion_antes', v_antes.obligacion_facturar, 'obligacion_despues', v.obligacion_facturar, 'fuente', v.obligacion_fuente,
                             'siempre_emitir', v.siempre_emitir, 'estado', v.estado_habilitacion));
  return v;
end $$;
revoke all on function public.fe_perfil_guardar(uuid, jsonb) from public, anon;
grant execute on function public.fe_perfil_guardar(uuid, jsonb) to authenticated;

create or replace function public._fe_rango_invalido(p_desde bigint, p_hasta bigint) returns boolean language sql immutable as $$
  select (p_desde is null) <> (p_hasta is null) or coalesce(p_desde > p_hasta, false) or coalesce(p_desde < 1, false);
$$;
revoke all on function public._fe_rango_invalido(bigint, bigint) from public, anon, authenticated;

-- Habilitación con KIAI: la registra el servicio o el superadministrador (los datos vienen de la respuesta de KIAI, no del navegador del dueño).
create or replace function public.fe_habilitacion_registrar(p_negocio_id uuid, p_estado text, p_suscriptor uuid default null, p_sede_kiai uuid default null,
  p_test_set text default null, p_prefijo text default null, p_resolucion text default null, p_desde bigint default null, p_hasta bigint default null,
  p_ambiente text default 'SANDBOX')
returns public.fe_perfil_tributario language plpgsql security definer set search_path = public as $$
declare v public.fe_perfil_tributario;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or coalesce(public.is_supersu(), false)) then raise exception 'NO_AUTORIZADO'; end if;
  if p_estado not in ('PENDIENTE_AUTORIZACION', 'HABILITACION_PRUEBAS', 'HABILITADO_PRODUCCION', 'SUSPENDIDO', 'ERROR') then raise exception 'ESTADO_INVALIDO'; end if;
  if p_ambiente not in ('SANDBOX', 'PRODUCCION') then raise exception 'AMBIENTE_INVALIDO'; end if;
  if (p_estado = 'HABILITADO_PRODUCCION' or p_ambiente = 'PRODUCCION')
     and not (select produccion_permitida from public.fe_config where id) then raise exception 'PRODUCCION_NO_PERMITIDA'; end if;
  if p_estado = 'HABILITADO_PRODUCCION' and p_ambiente <> 'PRODUCCION' then raise exception 'AMBIENTE_INVALIDO'; end if;
  select * into v from public.fe_perfil_tributario where negocio_id = p_negocio_id for update;
  if not found or v.estado_habilitacion in ('SIN_CONFIGURAR', 'INCOMPLETO') then raise exception 'PERFIL_INCOMPLETO'; end if;
  if public._fe_rango_invalido(p_desde, p_hasta) then raise exception 'RANGO_INVALIDO'; end if;
  update public.fe_perfil_tributario set estado_habilitacion = p_estado, ambiente = p_ambiente,
      kiai_suscriptor_id = coalesce(p_suscriptor, kiai_suscriptor_id), kiai_sede_id = coalesce(p_sede_kiai, kiai_sede_id),
      kiai_test_set_id = coalesce(p_test_set, kiai_test_set_id), prefijo = coalesce(p_prefijo, prefijo),
      resolucion_numero = coalesce(p_resolucion, resolucion_numero), rango_desde = coalesce(p_desde, rango_desde), rango_hasta = coalesce(p_hasta, rango_hasta),
      consecutivo_actual = coalesce(consecutivo_actual, p_desde), updated_at = now()
    where negocio_id = p_negocio_id returning * into v;
  insert into public.fe_perfil_historial (negocio_id, actor_id, accion, detalle)
  values (p_negocio_id, auth.uid(), 'HABILITACION_REGISTRADA', jsonb_build_object('estado', p_estado, 'ambiente', p_ambiente, 'prefijo', p_prefijo));
  return v;
end $$;
revoke all on function public.fe_habilitacion_registrar(uuid, text, uuid, uuid, text, text, text, bigint, bigint, text) from public, anon;
grant execute on function public.fe_habilitacion_registrar(uuid, text, uuid, uuid, text, text, text, bigint, bigint, text) to authenticated, service_role;

-- ═══ 8. Adicional: contratación, confirmación de pago, vencimiento, cancelación ═══
create or replace function public._fe_adicional_activo(p_negocio uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select a.estado = 'ACTIVO' and coalesce(a.activo_hasta, now()) > now() from public.fe_adicional a where a.negocio_id = p_negocio), false);
$$;
revoke all on function public._fe_adicional_activo(uuid) from public, anon, authenticated;
grant execute on function public._fe_adicional_activo(uuid) to service_role;

create or replace function public.fe_adicional_solicitar(p_negocio_id uuid)
returns public.fe_adicional language plpgsql security definer set search_path = public as $$
declare v_precio numeric; v public.fe_adicional;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  select ap.precio_mensual into v_precio from public.addon_precio ap join public.negocio n on n.pais_codigo = ap.pais_codigo
   where ap.addon_codigo = 'FACTURACION_ELECTRONICA' and n.id = p_negocio_id;
  if v_precio is null or v_precio <= 0 then raise exception 'ADDON_SIN_PRECIO'; end if;
  insert into public.fe_adicional (negocio_id, estado, precio_mensual) values (p_negocio_id, 'PENDIENTE_PAGO', v_precio)
  on conflict (negocio_id) do update set
      estado = case when public.fe_adicional.estado in ('NO_CONTRATADO', 'CANCELADO', 'PAGO_VENCIDO') then 'PENDIENTE_PAGO' else public.fe_adicional.estado end,
      precio_mensual = excluded.precio_mensual, updated_at = now()
    where public.fe_adicional.estado <> 'SUSPENDIDO'
  returning * into v;
  if v.negocio_id is null then raise exception 'ADICIONAL_SUSPENDIDO'; end if;
  return v;
end $$;
revoke all on function public.fe_adicional_solicitar(uuid) from public, anon;
grant execute on function public.fe_adicional_solicitar(uuid) to authenticated;

-- Solo el servicio (cuando la pasarela confirme el pago). Pulsar «contratar» NUNCA activa.
create or replace function public.fe_adicional_confirmar_pago(p_negocio_id uuid, p_referencia text, p_monto numeric)
returns public.fe_adicional language plpgsql security definer set search_path = public as $$
declare v public.fe_adicional; v_precio numeric;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  if p_referencia is null or length(btrim(p_referencia)) < 4 then raise exception 'REFERENCIA_INVALIDA'; end if;
  select * into v from public.fe_adicional where negocio_id = p_negocio_id for update;
  if not found or v.estado not in ('PENDIENTE_PAGO', 'PAGO_VENCIDO', 'ACTIVO') then raise exception 'ADICIONAL_NO_SOLICITADO'; end if;
  select ap.precio_mensual into v_precio from public.addon_precio ap join public.negocio n on n.pais_codigo = ap.pais_codigo
   where ap.addon_codigo = 'FACTURACION_ELECTRONICA' and n.id = p_negocio_id;
  if v_precio is null or p_monto is null or p_monto < v_precio then raise exception 'IMPORTE_NO_COINCIDE'; end if;
  insert into public.fe_adicional_pago (referencia, negocio_id, monto) values (p_referencia, p_negocio_id, p_monto) on conflict (referencia) do nothing;
  if not found then return v; end if;                           -- pago ya acreditado: no se duplica
  update public.fe_adicional set estado = 'ACTIVO', precio_mensual = v_precio,
      activo_desde = case when v.estado = 'ACTIVO' and coalesce(v.activo_hasta, now()) > now() then v.activo_desde else now() end,
      activo_hasta = greatest(coalesce(v.activo_hasta, now()), now()) + interval '1 month', motivo = null, updated_at = now()
    where negocio_id = p_negocio_id returning * into v;
  return v;
end $$;
revoke all on function public.fe_adicional_confirmar_pago(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.fe_adicional_confirmar_pago(uuid, text, numeric) to service_role;

create or replace function public.fe_adicional_marcar_vencidos()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_adicional set estado = 'PAGO_VENCIDO', updated_at = now() where estado = 'ACTIVO' and activo_hasta <= now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.fe_adicional_marcar_vencidos() from public, anon, authenticated;
grant execute on function public.fe_adicional_marcar_vencidos() to service_role;

create or replace function public.fe_adicional_cancelar(p_negocio_id uuid)
returns public.fe_adicional language plpgsql security definer set search_path = public as $$
declare v public.fe_adicional;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_adicional set estado = 'CANCELADO', updated_at = now() where negocio_id = p_negocio_id and estado in ('PENDIENTE_PAGO', 'ACTIVO', 'PAGO_VENCIDO')
    returning * into v;
  if not found then raise exception 'ADICIONAL_NO_CANCELABLE'; end if;     -- el historial de documentos no se toca
  return v;
end $$;
revoke all on function public.fe_adicional_cancelar(uuid) from public, anon;
grant execute on function public.fe_adicional_cancelar(uuid) to authenticated;

create or replace function public.fe_adicional_suspender(p_negocio_id uuid, p_motivo text)
returns public.fe_adicional language plpgsql security definer set search_path = public as $$
declare v public.fe_adicional;
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then raise exception 'MOTIVO_REQUERIDO'; end if;
  update public.fe_adicional set estado = 'SUSPENDIDO', motivo = btrim(p_motivo), updated_at = now() where negocio_id = p_negocio_id returning * into v;
  if not found then raise exception 'ADICIONAL_NO_ENCONTRADO'; end if;
  return v;
end $$;
revoke all on function public.fe_adicional_suspender(uuid, text) from public, anon;
grant execute on function public.fe_adicional_suspender(uuid, text) to authenticated;

-- ═══ 9. Foto de la venta y opciones de documentación ═══
create or replace function public._fe_snapshot_venta(p_reserva_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_lineas jsonb; v_bruto numeric; v_cobrado numeric; v_anticipo numeric; v_propina numeric; v_medios jsonb; v_pagado numeric;
begin
  select coalesce(jsonb_agg(l order by l ->> 'orden'), '[]'::jsonb), coalesce(sum((l ->> 'precio')::numeric * (l ->> 'cantidad')::numeric), 0)
    into v_lineas, v_bruto
  from (
    select jsonb_build_object('orden', '1' || s.nombre, 'codigo', 'SRV-' || left(rs.servicio_id::text, 8), 'descripcion', s.nombre, 'tipo', 'SERVICIO',
                              'cantidad', 1, 'precio', rs.precio_congelado_unitario) l
      from public.reserva_servicio rs join public.servicio s on s.id = rs.servicio_id where rs.reserva_id = p_reserva_id
    union all
    select jsonb_build_object('orden', '2' || p.nombre, 'codigo', 'PRD-' || left(vp.producto_id::text, 8), 'descripcion', p.nombre, 'tipo', 'PRODUCTO',
                              'cantidad', vp.cantidad, 'precio', vp.precio_unitario)
      from public.venta_producto vp join public.producto p on p.id = vp.producto_id where vp.reserva_id = p_reserva_id
  ) t;
  select coalesce(sum(monto), 0) into v_cobrado from public.pago where reserva_id = p_reserva_id and tipo = 'SALDO' and estado = 'APROBADO';
  select coalesce(sum(monto), 0) into v_propina from public.pago where reserva_id = p_reserva_id and tipo = 'PROPINA' and estado = 'APROBADO';
  v_anticipo := coalesce(public._anticipo_descontado_reserva(p_reserva_id), 0);
  select coalesce(jsonb_agg(jsonb_build_object('medio', m.pasarela, 'monto', m.monto)), '[]'::jsonb) into v_medios
    from (select pasarela, sum(monto) monto from public.pago where reserva_id = p_reserva_id and tipo = 'SALDO' and estado = 'APROBADO' group by pasarela) m;
  if v_anticipo > 0 then v_medios := v_medios || jsonb_build_array(jsonb_build_object('medio', 'ANTICIPO_PAGO_DIRECTO', 'monto', v_anticipo)); end if;
  v_pagado := least(v_bruto, v_cobrado + v_anticipo);
  return jsonb_build_object('lineas', v_lineas, 'bruto', v_bruto, 'descuento', v_bruto - v_pagado, 'total', v_pagado,
                            'propina', v_propina, 'medios_pago', v_medios, 'cobrado', v_cobrado, 'anticipo', v_anticipo);
end $$;
revoke all on function public._fe_snapshot_venta(uuid) from public, anon, authenticated;
grant execute on function public._fe_snapshot_venta(uuid) to service_role;

create or replace function public._fe_opciones(p_reserva public.reserva)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_perfil public.fe_perfil_tributario; v_modulo boolean; v_factura boolean := false; v_interno boolean := false;
  v_m_factura text; v_m_interno text; v_doc public.fe_documento;
begin
  v_modulo := public._fe_adicional_activo(p_reserva.negocio_id);
  select * into v_perfil from public.fe_perfil_tributario where negocio_id = p_reserva.negocio_id;
  select * into v_doc from public.fe_documento where reserva_id = p_reserva.id and tipo in ('FACTURA', 'COMPROBANTE_INTERNO');
  if not v_modulo then
    v_m_factura := 'El complemento StylerNow Facturación Electrónica no está activo.';
    v_m_interno := v_m_factura;
  else
    if v_perfil.negocio_id is null or v_perfil.estado_habilitacion not in ('HABILITACION_PRUEBAS', 'HABILITADO_PRODUCCION') then
      v_m_factura := 'La facturación electrónica de tu negocio aún no está habilitada (estado: ' || coalesce(v_perfil.estado_habilitacion, 'SIN_CONFIGURAR') || ').';
    else v_factura := true; end if;
    if v_perfil.negocio_id is null then v_m_interno := 'Falta configurar el perfil tributario.';
    elsif v_perfil.siempre_emitir then v_m_interno := 'Configuraste emitir siempre factura electrónica.';
    elsif v_perfil.obligacion_facturar = 'OBLIGADO' then v_m_interno := 'Tu negocio está declarado como obligado a facturar: esta operación requiere factura electrónica.';
    elsif v_perfil.obligacion_facturar = 'INDETERMINADA' then v_m_interno := 'No se pudo determinar con seguridad si tu negocio está obligado a facturar. Por precaución el comprobante interno no está disponible; confirma con tu contador.';
    else v_interno := true; end if;
  end if;
  return jsonb_build_object('modulo_activo', v_modulo, 'factura', jsonb_build_object('permitida', v_factura, 'motivo', v_m_factura),
    'interno', jsonb_build_object('permitida', v_interno, 'motivo', v_m_interno),
    'obligacion', coalesce(v_perfil.obligacion_facturar, 'INDETERMINADA'), 'siempre_emitir', coalesce(v_perfil.siempre_emitir, false),
    'documento', case when v_doc.id is null then null else jsonb_build_object('id', v_doc.id, 'tipo', v_doc.tipo, 'estado', v_doc.estado) end);
end $$;
revoke all on function public._fe_opciones(public.reserva) from public, anon, authenticated;
grant execute on function public._fe_opciones(public.reserva) to service_role;

-- Opciones para el modal. «primera_vez» es true solo la primera vez por venta (el modal aparece una vez; luego se retoma desde el historial).
create or replace function public.fe_opciones_documento(p_reserva_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r public.reserva; v_o jsonb; v_vd public.fe_venta_documentacion; v_primera boolean := false; v_filas integer;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_r from public.reserva where id = p_reserva_id;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public._fe_gestor(v_r.negocio_id, v_r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if v_r.estado <> 'COMPLETADA' then raise exception 'RESERVA_NO_COMPLETADA'; end if;
  v_o := public._fe_opciones(v_r);
  if (v_o ->> 'modulo_activo')::boolean then
    insert into public.fe_venta_documentacion (reserva_id, negocio_id, modal_mostrado_at) values (p_reserva_id, v_r.negocio_id, now())
      on conflict (reserva_id) do nothing;
    get diagnostics v_filas = row_count;
    v_primera := v_filas > 0;
    select * into v_vd from public.fe_venta_documentacion where reserva_id = p_reserva_id;
    v_o := v_o || jsonb_build_object('primera_vez', v_primera, 'estado_documental', v_vd.estado);
  end if;
  return v_o;
end $$;
revoke all on function public.fe_opciones_documento(uuid) from public, anon;
grant execute on function public.fe_opciones_documento(uuid) to authenticated;

-- ═══ 10. Comprobante interno ═══
create or replace function public.fe_generar_comprobante_interno(p_reserva_id uuid)
returns public.fe_documento language plpgsql security definer set search_path = public as $$
declare v_r public.reserva; v_o jsonb; v_s jsonb; v_n bigint; v_doc public.fe_documento; v_cliente jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_r from public.reserva where id = p_reserva_id for update;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public._fe_gestor(v_r.negocio_id, v_r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if v_r.estado <> 'COMPLETADA' then raise exception 'RESERVA_NO_COMPLETADA'; end if;
  select * into v_doc from public.fe_documento where reserva_id = p_reserva_id and tipo in ('FACTURA', 'COMPROBANTE_INTERNO');
  if found then return v_doc; end if;                                       -- ya existe: se muestra, no se duplica ni se convierte
  v_o := public._fe_opciones(v_r);
  if not (v_o -> 'interno' ->> 'permitida')::boolean then raise exception 'COMPROBANTE_INTERNO_NO_PERMITIDO: %', coalesce(v_o -> 'interno' ->> 'motivo', ''); end if;

  insert into public.fe_comprobante_secuencia (negocio_id, ultimo) values (v_r.negocio_id, 1)
    on conflict (negocio_id) do update set ultimo = public.fe_comprobante_secuencia.ultimo + 1 returning ultimo into v_n;
  v_s := public._fe_snapshot_venta(p_reserva_id);
  select jsonb_build_object('nombre', p.nombre, 'email', p.email, 'telefono', p.telefono) into v_cliente from public.perfil p where p.id = v_r.cliente_id;
  insert into public.fe_documento (negocio_id, sede_id, reserva_id, tipo, estado, numero_interno, lineas, totales, medios_pago, propina, comprador, decidido_por, decidido_at)
  values (v_r.negocio_id, v_r.sede_id, p_reserva_id, 'COMPROBANTE_INTERNO', 'GENERADO', v_n, v_s -> 'lineas',
          jsonb_build_object('bruto', v_s -> 'bruto', 'descuento', v_s -> 'descuento', 'total', v_s -> 'total'),
          v_s -> 'medios_pago', (v_s ->> 'propina')::numeric, v_cliente, auth.uid(), now())
  returning * into v_doc;
  insert into public.fe_venta_documentacion (reserva_id, negocio_id, estado, decidido_por, decidido_at, motivo)
    values (p_reserva_id, v_r.negocio_id, 'COMPROBANTE_INTERNO', auth.uid(), now(), 'Obligación declarada: NO_OBLIGADO')
    on conflict (reserva_id) do update set estado = 'COMPROBANTE_INTERNO', decidido_por = auth.uid(), decidido_at = now(), motivo = 'Obligación declarada: NO_OBLIGADO';
  insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, actor_id) values (v_doc.id, v_r.negocio_id, 'COMPROBANTE_INTERNO_GENERADO', 'GENERADO', auth.uid());
  return v_doc;
end $$;
revoke all on function public.fe_generar_comprobante_interno(uuid) from public, anon;
grant execute on function public.fe_generar_comprobante_interno(uuid) to authenticated;

-- ═══ 11. Factura: cliente fiscal, borrador y confirmación ═══
create or replace function public._fe_validar_comprador(p jsonb)
returns void language plpgsql immutable as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'COMPRADOR_INVALIDO'; end if;
  if coalesce(p ->> 'tipo_documento', '') not in ('NIT', 'CC', 'CE', 'PASAPORTE', 'PPT') then raise exception 'COMPRADOR_TIPO_DOCUMENTO'; end if;
  if coalesce(p ->> 'numero', '') !~ '^[0-9A-Za-z]{4,20}$' then raise exception 'COMPRADOR_NUMERO'; end if;
  if (p ->> 'tipo_documento') = 'NIT' and coalesce(p ->> 'dv', '') !~ '^[0-9]$' then raise exception 'COMPRADOR_DV'; end if;
  if length(btrim(coalesce(p ->> 'razon_social', ''))) < 2 then raise exception 'COMPRADOR_NOMBRE'; end if;
  if coalesce(p ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'COMPRADOR_CORREO'; end if;
  if coalesce(p ->> 'tipo_persona', 'NATURAL') not in ('NATURAL', 'JURIDICA') then raise exception 'COMPRADOR_TIPO_PERSONA'; end if;
end $$;

create or replace function public.fe_cliente_fiscal_guardar(p_negocio_id uuid, p_cliente_id uuid, p_datos jsonb)
returns public.fe_cliente_fiscal language plpgsql security definer set search_path = public as $$
declare v public.fe_cliente_fiscal;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not public._fe_gestor(p_negocio_id) then raise exception 'NO_AUTORIZADO'; end if;
  perform public._fe_validar_comprador(p_datos);
  insert into public.fe_cliente_fiscal (negocio_id, cliente_id, tipo_persona, tipo_documento, numero, dv, razon_social, email, direccion, ciudad, updated_by)
  values (p_negocio_id, p_cliente_id, coalesce(p_datos ->> 'tipo_persona', 'NATURAL'), p_datos ->> 'tipo_documento', p_datos ->> 'numero', p_datos ->> 'dv',
          btrim(p_datos ->> 'razon_social'), p_datos ->> 'email', p_datos ->> 'direccion', p_datos ->> 'ciudad', auth.uid())
  on conflict (negocio_id, cliente_id) do update set tipo_persona = excluded.tipo_persona, tipo_documento = excluded.tipo_documento, numero = excluded.numero,
      dv = excluded.dv, razon_social = excluded.razon_social, email = excluded.email, direccion = excluded.direccion, ciudad = excluded.ciudad,
      updated_by = auth.uid(), updated_at = now()
  returning * into v;
  return v;
end $$;
revoke all on function public.fe_cliente_fiscal_guardar(uuid, uuid, jsonb) from public, anon;
grant execute on function public.fe_cliente_fiscal_guardar(uuid, uuid, jsonb) to authenticated;

-- Datos para precargar el paso de confirmación: ficha fiscal si existe; si no, lo poco que tiene el CRM (nombre y correo).
create or replace function public.fe_cliente_para_factura(p_reserva_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r public.reserva; v_f public.fe_cliente_fiscal; v_p public.perfil;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_r from public.reserva where id = p_reserva_id;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public._fe_gestor(v_r.negocio_id, v_r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  select * into v_f from public.fe_cliente_fiscal where negocio_id = v_r.negocio_id and cliente_id = v_r.cliente_id;
  if found then
    return jsonb_build_object('existe', true, 'cliente_id', v_r.cliente_id, 'origen', 'FICHA_FISCAL', 'datos',
      jsonb_build_object('tipo_persona', v_f.tipo_persona, 'tipo_documento', v_f.tipo_documento, 'numero', v_f.numero, 'dv', v_f.dv,
                         'razon_social', v_f.razon_social, 'email', v_f.email, 'direccion', v_f.direccion, 'ciudad', v_f.ciudad));
  end if;
  select * into v_p from public.perfil where id = v_r.cliente_id;
  return jsonb_build_object('existe', v_p.id is not null, 'cliente_id', v_r.cliente_id, 'origen', 'CRM_SIN_IDENTIFICACION', 'datos',
    jsonb_build_object('razon_social', v_p.nombre, 'email', v_p.email));
end $$;
revoke all on function public.fe_cliente_para_factura(uuid) from public, anon;
grant execute on function public.fe_cliente_para_factura(uuid) to authenticated;

create or replace function public.fe_preparar_factura(p_reserva_id uuid, p_comprador jsonb, p_guardar_cliente boolean default false)
returns public.fe_documento language plpgsql security definer set search_path = public as $$
declare
  v_r public.reserva; v_o jsonb; v_perfil public.fe_perfil_tributario; v_s jsonb; v_doc public.fe_documento;
  v_lineas jsonb := '[]'::jsonb; v_l jsonb; v_factor numeric; v_total numeric; v_base numeric; v_iva numeric;
  v_sum_base numeric := 0; v_sum_iva numeric := 0; v_sum_total numeric := 0; v_t numeric;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_r from public.reserva where id = p_reserva_id for update;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public._fe_gestor(v_r.negocio_id, v_r.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if v_r.estado <> 'COMPLETADA' then raise exception 'RESERVA_NO_COMPLETADA'; end if;
  perform public._fe_validar_comprador(p_comprador);

  select * into v_doc from public.fe_documento where reserva_id = p_reserva_id and tipo in ('FACTURA', 'COMPROBANTE_INTERNO') for update;
  if found then
    if v_doc.tipo = 'COMPROBANTE_INTERNO' then raise exception 'YA_TIENE_COMPROBANTE_INTERNO'; end if;   -- convertir exige un proceso explícito aparte
    if v_doc.estado not in ('BORRADOR', 'RECHAZADA', 'ERROR_TECNICO') then return v_doc; end if;         -- ya en curso o aceptada: no se toca ni se duplica
  end if;

  v_o := public._fe_opciones(v_r);
  if not (v_o -> 'factura' ->> 'permitida')::boolean then raise exception 'FACTURA_NO_DISPONIBLE: %', coalesce(v_o -> 'factura' ->> 'motivo', ''); end if;
  select * into v_perfil from public.fe_perfil_tributario where negocio_id = v_r.negocio_id;
  v_s := public._fe_snapshot_venta(p_reserva_id);
  if (v_s ->> 'total')::numeric <= 0 then raise exception 'VENTA_SIN_VALOR_A_FACTURAR'; end if;

  v_factor := case when (v_s ->> 'bruto')::numeric = 0 then 1 else (v_s ->> 'total')::numeric / (v_s ->> 'bruto')::numeric end;
  v_t := case when v_perfil.responsable_iva then v_perfil.tarifa_iva else 0 end;
  for v_l in select * from jsonb_array_elements(v_s -> 'lineas') loop
    v_total := round((v_l ->> 'precio')::numeric * (v_l ->> 'cantidad')::numeric * v_factor, 2);
    if v_t = 0 then v_base := v_total; v_iva := 0;
    elsif v_perfil.precios_incluyen_iva then v_base := round(v_total / (1 + v_t / 100), 2); v_iva := v_total - v_base;
    else v_base := v_total; v_iva := round(v_total * v_t / 100, 2); v_total := v_base + v_iva; end if;
    v_sum_base := v_sum_base + v_base; v_sum_iva := v_sum_iva + v_iva; v_sum_total := v_sum_total + v_total;
    v_lineas := v_lineas || jsonb_build_array((v_l - 'orden') || jsonb_build_object('base', v_base, 'iva', v_iva, 'tarifa_iva', v_t, 'total', v_total));
  end loop;

  if v_doc.id is null then
    insert into public.fe_documento (negocio_id, sede_id, reserva_id, tipo, estado, ambiente, comprador, lineas, totales, medios_pago, propina, notas, decidido_por, decidido_at)
    values (v_r.negocio_id, v_r.sede_id, p_reserva_id, 'FACTURA', 'BORRADOR', v_perfil.ambiente, p_comprador, v_lineas,
            jsonb_build_object('base', v_sum_base, 'iva', v_sum_iva, 'total', v_sum_total, 'descuento', v_s -> 'descuento'), v_s -> 'medios_pago', (v_s ->> 'propina')::numeric,
            'La propina no forma parte del valor de la factura. Pendiente confirmar con KIAI cómo se representa.', auth.uid(), now())
    returning * into v_doc;
    insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, actor_id) values (v_doc.id, v_r.negocio_id, 'BORRADOR_CREADO', 'BORRADOR', auth.uid());
  else
    -- Corrección tras rechazo o error: se reutiliza el mismo documento (misma clave de idempotencia y mismo consecutivo), no se crea otra factura.
    update public.fe_documento set comprador = p_comprador, lineas = v_lineas, estado = 'BORRADOR', motivo_rechazo = null, updated_at = now(),
        totales = jsonb_build_object('base', v_sum_base, 'iva', v_sum_iva, 'total', v_sum_total, 'descuento', v_s -> 'descuento'), medios_pago = v_s -> 'medios_pago'
      where id = v_doc.id returning * into v_doc;
    insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, actor_id) values (v_doc.id, v_r.negocio_id, 'BORRADOR_CORREGIDO', 'BORRADOR', auth.uid());
  end if;
  insert into public.fe_venta_documentacion (reserva_id, negocio_id, estado, decidido_por, decidido_at)
    values (p_reserva_id, v_r.negocio_id, 'FACTURA', auth.uid(), now())
    on conflict (reserva_id) do update set estado = 'FACTURA', decidido_por = auth.uid(), decidido_at = now();
  if p_guardar_cliente then perform public.fe_cliente_fiscal_guardar(v_r.negocio_id, v_r.cliente_id, p_comprador); end if;
  return v_doc;
end $$;
revoke all on function public.fe_preparar_factura(uuid, jsonb, boolean) from public, anon;
grant execute on function public.fe_preparar_factura(uuid, jsonb, boolean) to authenticated;

-- Confirmación final: asigna consecutivo (una vez) y deja la solicitud en cola. Idempotente.
create or replace function public.fe_confirmar_emision(p_documento_id uuid)
returns public.fe_documento language plpgsql security definer set search_path = public as $$
declare v_doc public.fe_documento; v_perfil public.fe_perfil_tributario; v_n bigint;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_doc from public.fe_documento where id = p_documento_id for update;
  if not found or v_doc.tipo <> 'FACTURA' then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if not public._fe_gestor(v_doc.negocio_id, v_doc.sede_id) then raise exception 'NO_AUTORIZADO'; end if;
  if v_doc.estado not in ('BORRADOR', 'RECHAZADA', 'ERROR_TECNICO') then return v_doc; end if;   -- doble clic o segunda solicitud: devuelve lo existente
  if not public._fe_adicional_activo(v_doc.negocio_id) then raise exception 'ADICIONAL_NO_ACTIVO'; end if;
  select * into v_perfil from public.fe_perfil_tributario where negocio_id = v_doc.negocio_id for update;
  if not found or v_perfil.estado_habilitacion not in ('HABILITACION_PRUEBAS', 'HABILITADO_PRODUCCION') then raise exception 'EMISOR_NO_HABILITADO'; end if;
  if v_perfil.ambiente = 'PRODUCCION' and not (select produccion_permitida from public.fe_config where id) then raise exception 'PRODUCCION_NO_PERMITIDA'; end if;
  if v_doc.consecutivo is null then
    if v_perfil.prefijo is null or v_perfil.rango_desde is null or v_perfil.rango_hasta is null then raise exception 'NUMERACION_NO_CONFIGURADA'; end if;
    v_n := greatest(coalesce(v_perfil.consecutivo_actual, v_perfil.rango_desde), v_perfil.rango_desde);
    if v_n > v_perfil.rango_hasta then raise exception 'NUMERACION_AGOTADA'; end if;
    update public.fe_perfil_tributario set consecutivo_actual = v_n + 1 where negocio_id = v_doc.negocio_id;
    update public.fe_documento set prefijo = v_perfil.prefijo, consecutivo = v_n where id = v_doc.id;
  end if;
  update public.fe_documento set estado = 'EN_COLA', ambiente = v_perfil.ambiente, decidido_por = auth.uid(), decidido_at = now(), updated_at = now()
    where id = v_doc.id returning * into v_doc;
  insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, actor_id) values (v_doc.id, v_doc.negocio_id, 'EMISION_CONFIRMADA', 'EN_COLA', auth.uid());
  return v_doc;
end $$;
revoke all on function public.fe_confirmar_emision(uuid) from public, anon;
grant execute on function public.fe_confirmar_emision(uuid) to authenticated;

-- ═══ 12. Trabajo del servidor con KIAI (solo service_role) ═══
create or replace function public.fe_tomar_envios(p_limite integer default 10)
returns table (documento_id uuid) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  return query
    with c as (select d.id from public.fe_documento d where d.tipo = 'FACTURA' and d.estado = 'EN_COLA' order by d.updated_at limit greatest(p_limite, 1) for update skip locked)
    update public.fe_documento d set estado = 'ENVIANDO', intentos = d.intentos + 1, enviado_at = now(), updated_at = now()
      from c where d.id = c.id returning d.id;
end $$;
revoke all on function public.fe_tomar_envios(integer) from public, anon, authenticated;
grant execute on function public.fe_tomar_envios(integer) to service_role;

-- Resultado semántico. Reglas: ACEPTADA es final; RECHAZADA/ERROR no pisan una aceptación; un evento externo repetido no se reprocesa.
create or replace function public.fe_registrar_resultado(p_documento_id uuid, p_estado text, p_doce_id uuid default null, p_cufe text default null,
  p_motivo text default null, p_peticion jsonb default null, p_respuesta jsonb default null, p_evento_externo text default null, p_representacion_b64 text default null)
returns public.fe_documento language plpgsql security definer set search_path = public as $$
declare v public.fe_documento; v_orden jsonb := '{"EN_COLA":1,"ENVIANDO":2,"EN_VALIDACION":3,"ERROR_TECNICO":3,"RECHAZADA":4,"ACEPTADA":5}';
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  if p_estado not in ('EN_COLA', 'EN_VALIDACION', 'ACEPTADA', 'RECHAZADA', 'ERROR_TECNICO') then raise exception 'ESTADO_INVALIDO'; end if;
  select * into v from public.fe_documento where id = p_documento_id for update;
  if not found or v.tipo <> 'FACTURA' then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if p_estado = 'ACEPTADA' and (p_cufe is null or length(p_cufe) < 8) then raise exception 'ACEPTADA_SIN_CUFE'; end if;
  if p_evento_externo is not null and exists (select 1 from public.fe_documento_evento where documento_id = p_documento_id and evento_externo_id = p_evento_externo) then
    return v;                                                                 -- evento duplicado
  end if;
  insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, evento_externo_id, detalle)
    values (p_documento_id, v.negocio_id, 'RESULTADO_' || p_estado, p_estado, p_evento_externo, jsonb_build_object('motivo', p_motivo, 'estado_anterior', v.estado));
  insert into public.fe_documento_payload (documento_id, negocio_id, peticion, respuesta, representacion_b64)
    values (p_documento_id, v.negocio_id, p_peticion, p_respuesta, p_representacion_b64)
    on conflict (documento_id) do update set peticion = coalesce(excluded.peticion, public.fe_documento_payload.peticion),
        respuesta = coalesce(excluded.respuesta, public.fe_documento_payload.respuesta),
        representacion_b64 = coalesce(excluded.representacion_b64, public.fe_documento_payload.representacion_b64), updated_at = now();
  -- Fuera de orden / tardío: un estado menos avanzado no retrocede al documento (se conserva el evento arriba).
  if v.estado = 'ACEPTADA' or (v.estado = 'RECHAZADA' and p_estado in ('EN_VALIDACION', 'ERROR_TECNICO', 'EN_COLA')) then return v; end if;
  update public.fe_documento set estado = p_estado, kiai_doce_id = coalesce(p_doce_id, kiai_doce_id), cufe = coalesce(p_cufe, cufe),
      motivo_rechazo = case when p_estado in ('RECHAZADA', 'ERROR_TECNICO') then p_motivo else null end,
      aceptada_at = case when p_estado = 'ACEPTADA' then now() else aceptada_at end, updated_at = now()
    where id = p_documento_id returning * into v;
  return v;
end $$;
revoke all on function public.fe_registrar_resultado(uuid, text, uuid, text, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.fe_registrar_resultado(uuid, text, uuid, text, text, jsonb, jsonb, text, text) to service_role;

-- Un envío que quedó «ENVIANDO» sin respuesta es INCIERTO: pudo haber salido. No se reenvía solo; se pasa a consulta.
create or replace function public.fe_marcar_inciertos(p_minutos integer default 10)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'NO_AUTORIZADO'; end if;
  update public.fe_documento set estado = case when kiai_doce_id is not null then 'EN_VALIDACION' else 'ERROR_TECNICO' end,
      motivo_rechazo = case when kiai_doce_id is null then 'ENVIO_INCIERTO: sin respuesta de KIAI. Consultar antes de reintentar.' else motivo_rechazo end, updated_at = now()
    where tipo = 'FACTURA' and estado = 'ENVIANDO' and enviado_at < now() - make_interval(mins => p_minutos);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.fe_marcar_inciertos(integer) from public, anon, authenticated;
grant execute on function public.fe_marcar_inciertos(integer) to service_role;

-- ═══ 13. Devoluciones: ajuste proporcional de comisiones y nota crédito PREPARADA (no emitida) ═══
alter table public.ganancia_ajuste add column if not exists devolucion_id uuid references public.venta_devolucion(id);
create unique index if not exists ganancia_ajuste_una_por_devolucion on public.ganancia_ajuste (devolucion_id, ganancia_id) where devolucion_id is not null;

create or replace function public.registrar_devolucion_pos(
  p_reserva_id uuid, p_tipo text, p_monto numeric, p_medio text, p_motivo text,
  p_items jsonb default '[]'::jsonb, p_clave_idempotencia text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reserva public.reserva; v_previa public.venta_devolucion; v_cobrado numeric; v_devuelto numeric; v_item jsonb; v_producto uuid; v_cant int;
  v_vendido int; v_ya int; v_id uuid; v_ratio numeric; v_g record; v_ajustes int := 0; v_fact public.fe_documento; v_nc uuid; v_s jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_reserva from public.reserva where id = p_reserva_id for update;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not (coalesce(public.is_barberia_de(v_reserva.negocio_id), false) or coalesce(public.is_guardian_de_sede(v_reserva.sede_id), false)) then raise exception 'NO_AUTORIZADO'; end if;
  if not public._plan_incluye(v_reserva.negocio_id, 'devoluciones_pos') then raise exception 'PLAN_NO_INCLUYE_DEVOLUCIONES'; end if;
  if p_clave_idempotencia is null or length(p_clave_idempotencia) < 8 then raise exception 'CLAVE_IDEMPOTENCIA_REQUERIDA'; end if;
  if p_tipo not in ('TOTAL', 'PARCIAL') then raise exception 'TIPO_DEVOLUCION_INVALIDO'; end if;
  if p_medio not in ('EFECTIVO', 'DATAFONO_PROPIO') then raise exception 'METODO_PAGO_INVALIDO'; end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then raise exception 'MOTIVO_REQUERIDO'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'MONTO_INVALIDO'; end if;

  select * into v_previa from public.venta_devolucion where negocio_id = v_reserva.negocio_id and clave_idempotencia = p_clave_idempotencia;
  if found then return jsonb_build_object('id', v_previa.id, 'monto', v_previa.monto, 'repetida', true); end if;
  if v_reserva.estado <> 'COMPLETADA' then raise exception 'RESERVA_NO_COMPLETADA'; end if;

  select coalesce(sum(monto), 0) into v_cobrado from public.pago where reserva_id = p_reserva_id and tipo = 'SALDO' and estado = 'APROBADO';
  select coalesce(sum(monto), 0) into v_devuelto from public.venta_devolucion where reserva_id = p_reserva_id;
  if p_monto > v_cobrado - v_devuelto then raise exception 'DEVOLUCION_EXCEDE_COBRADO'; end if;
  if p_tipo = 'TOTAL' and p_monto <> v_cobrado - v_devuelto then raise exception 'MONTO_TOTAL_NO_COINCIDE'; end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then raise exception 'ITEMS_INVALIDOS'; end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (v_item ->> 'producto_id') is null or (v_item ->> 'cantidad') is null or (v_item ->> 'cantidad') !~ '^[0-9]{1,5}$' or (v_item ->> 'cantidad')::int <= 0 then raise exception 'ITEMS_INVALIDOS'; end if;
    v_producto := (v_item ->> 'producto_id')::uuid; v_cant := (v_item ->> 'cantidad')::int;
    select coalesce(sum(cantidad), 0) into v_vendido from public.venta_producto where reserva_id = p_reserva_id and producto_id = v_producto;
    select coalesce(sum((i ->> 'cantidad')::int), 0) into v_ya from public.venta_devolucion d, jsonb_array_elements(d.items) i
      where d.reserva_id = p_reserva_id and (i ->> 'producto_id')::uuid = v_producto;
    if v_cant > v_vendido - v_ya then raise exception 'CANTIDAD_DEVUELTA_EXCEDE'; end if;
    insert into public.producto_stock (negocio_id, producto_id, sede_id, stock_actual, stock_minimo) values (v_reserva.negocio_id, v_producto, v_reserva.sede_id, 0, 0) on conflict (producto_id, sede_id) do nothing;
    update public.producto_stock set stock_actual = stock_actual + v_cant where producto_id = v_producto and sede_id = v_reserva.sede_id;
    insert into public.movimiento_inventario (negocio_id, sede_id, producto_id, tipo, cantidad, motivo, referencia_reserva_id, actor_id)
    values (v_reserva.negocio_id, v_reserva.sede_id, v_producto, 'ENTRADA', v_cant, 'Devolución POS', p_reserva_id, auth.uid());
  end loop;

  insert into public.venta_devolucion (negocio_id, sede_id, reserva_id, tipo, motivo, monto, medio, items, clave_idempotencia, actor_id, requiere_ajuste_comision, requiere_revision_nota_credito)
  values (v_reserva.negocio_id, v_reserva.sede_id, p_reserva_id, p_tipo, btrim(p_motivo), p_monto, p_medio, coalesce(p_items, '[]'::jsonb), p_clave_idempotencia, auth.uid(), false, (select exists (select 1 from public.fe_documento where reserva_id = p_reserva_id and tipo = 'FACTURA' and estado = 'ACEPTADA')))
  returning id into v_id;

  -- Comisiones: ajuste NEGATIVO proporcional a lo devuelto; la comisión original se conserva y el ajuste queda pendiente de liquidar (patrón de la migración 201).
  v_ratio := p_monto / v_cobrado;
  for v_g in select id, negocio_id, sede_id, staff_id, comision from public.staff_ganancia where reserva_id = p_reserva_id and comision > 0 and estado_comision in ('PENDIENTE', 'LIQUIDADA') loop
    insert into public.ganancia_ajuste (negocio_id, sede_id, staff_id, ganancia_id, monto, motivo, creado_por, devolucion_id)
    values (v_g.negocio_id, v_g.sede_id, v_g.staff_id, v_g.id, -round(v_g.comision * v_ratio, 2),
            'Ajuste proporcional por devolución ' || v_id::text || ': ' || btrim(p_motivo), auth.uid(), v_id)
    on conflict do nothing;
    v_ajustes := v_ajustes + 1;
  end loop;

  -- Nota crédito: solo se PREPARA si hay una factura aceptada de esta venta. Con comprobante interno o sin documento no existe nota crédito electrónica.
  v_nc := null;
  select * into v_fact from public.fe_documento where reserva_id = p_reserva_id and tipo = 'FACTURA' and estado = 'ACEPTADA';
  if found then
    v_s := jsonb_build_object('devolucion_id', v_id, 'monto', p_monto, 'motivo', btrim(p_motivo), 'items', coalesce(p_items, '[]'::jsonb));
    insert into public.fe_documento (negocio_id, sede_id, reserva_id, tipo, estado, documento_origen_id, devolucion_id, ambiente, comprador, lineas, totales, medios_pago, notas, decidido_por, decidido_at)
    values (v_reserva.negocio_id, v_reserva.sede_id, p_reserva_id, 'NOTA_CREDITO', 'PREPARADA', v_fact.id, v_id, v_fact.ambiente, v_fact.comprador, v_fact.lineas,
            jsonb_build_object('total', p_monto), '[]'::jsonb,
            'Preparada, NO emitida: pendiente de confirmación de KIAI sobre el procedimiento de notas crédito. ' || v_s::text, auth.uid(), now())
    returning id into v_nc;
    insert into public.fe_documento_evento (documento_id, negocio_id, evento, estado_resultante, actor_id) values (v_nc, v_reserva.negocio_id, 'NOTA_CREDITO_PREPARADA', 'PREPARADA', auth.uid());
  end if;

  perform public._auditar('reserva', p_reserva_id, 'VENTA_DEVOLUCION', v_reserva.negocio_id, null,
    jsonb_build_object('devolucion_id', v_id, 'tipo', p_tipo, 'monto', p_monto, 'medio', p_medio, 'items', coalesce(p_items, '[]'::jsonb),
                       'ajustes_comision', v_ajustes, 'nota_credito_preparada', v_nc is not null), btrim(p_motivo));
  return jsonb_build_object('id', v_id, 'monto', p_monto, 'repetida', false, 'ajustes_comision', v_ajustes, 'nota_credito_preparada', v_nc is not null, 'nota_credito_id', v_nc);
end $$;
revoke all on function public.registrar_devolucion_pos(uuid, text, numeric, text, text, jsonb, text) from public, anon;
grant execute on function public.registrar_devolucion_pos(uuid, text, numeric, text, text, jsonb, text) to authenticated;

-- ═══ 14. Superadministrador: consumo, costos y margen ═══
create or replace function public.fe_consumo_mensual(p_anio integer, p_mes integer)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_cfg public.fe_config; v_total integer; v_unit numeric; v_ini timestamptz; v_fin timestamptz; v_neg jsonb; v_ingreso numeric := 0; v_conc public.fe_consumo_conciliacion;
  v_alertas jsonb := '[]'::jsonb; v_costo numeric; v_precio numeric;
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_mes not between 1 and 12 then raise exception 'MES_INVALIDO'; end if;
  select * into v_cfg from public.fe_config where id;
  v_ini := make_timestamptz(p_anio, p_mes, 1, 0, 0, 0, 'America/Bogota'); v_fin := v_ini + interval '1 month';
  select ap.precio_mensual into v_precio from public.addon_precio ap where ap.addon_codigo = 'FACTURACION_ELECTRONICA' and ap.pais_codigo = 'CO';

  -- Solo FACTURAS aceptadas (y notas crédito si la configuración lo indica). Nunca comprobantes internos ni POS electrónico.
  select coalesce(sum((case when d.tipo = 'FACTURA' and d.estado = 'ACEPTADA' then 1 else 0 end)
                    + (case when v_cfg.cuenta_notas_credito and d.tipo = 'NOTA_CREDITO' and d.estado = 'ACEPTADA' then 1 else 0 end)), 0)::int
    into v_total
    from public.fe_documento d
   where d.tipo in ('FACTURA', 'NOTA_CREDITO') and coalesce(d.aceptada_at, d.updated_at) >= v_ini and coalesce(d.aceptada_at, d.updated_at) < v_fin;
  v_unit := public.fe_tarifa_unitaria(v_total);   -- regla de la propuesta: el rango alcanzado aplica a todos los documentos del mes (a confirmar con KIAI)

  with c as (
    select d.negocio_id,
           count(*) filter (where d.tipo = 'FACTURA' and d.estado = 'ACEPTADA')::int aceptadas,
           count(*) filter (where d.tipo = 'FACTURA' and d.estado = 'RECHAZADA')::int rechazadas,
           count(*) filter (where d.tipo = 'FACTURA' and d.estado in ('EN_COLA', 'ENVIANDO', 'EN_VALIDACION'))::int pendientes,
           count(*) filter (where d.tipo = 'NOTA_CREDITO' and d.estado = 'ACEPTADA')::int nc
      from public.fe_documento d
     where d.tipo in ('FACTURA', 'NOTA_CREDITO') and coalesce(d.aceptada_at, d.updated_at) >= v_ini and coalesce(d.aceptada_at, d.updated_at) < v_fin
     group by d.negocio_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'negocio_id', c.negocio_id, 'negocio', n.nombre, 'aceptadas', c.aceptadas, 'rechazadas', c.rechazadas, 'pendientes', c.pendientes, 'notas_credito', c.nc,
      'documentos_cobrables', c.aceptadas + case when v_cfg.cuenta_notas_credito then c.nc else 0 end,
      'costo_estimado', (c.aceptadas + case when v_cfg.cuenta_notas_credito then c.nc else 0 end) * v_unit,
      'ingreso', case when a.estado = 'ACTIVO' then v_precio else 0 end,
      'margen', case when a.estado = 'ACTIVO' then v_precio else 0 end - (c.aceptadas + case when v_cfg.cuenta_notas_credito then c.nc else 0 end) * v_unit)
    order by c.aceptadas desc), '[]'::jsonb), coalesce(sum(case when a.estado = 'ACTIVO' then v_precio else 0 end), 0)
    into v_neg, v_ingreso
  from c join public.negocio n on n.id = c.negocio_id left join public.fe_adicional a on a.negocio_id = c.negocio_id;
  v_costo := v_total * v_unit;
  select * into v_conc from public.fe_consumo_conciliacion where anio = p_anio and mes = p_mes;

  if v_total >= v_cfg.alerta_docs_mes then v_alertas := v_alertas || jsonb_build_array('Consumo del mes (' || v_total || ') alcanzó el umbral configurado (' || v_cfg.alerta_docs_mes || ').'); end if;
  if v_ingreso > 0 and (v_ingreso - v_costo) / v_ingreso * 100 < v_cfg.alerta_margen_pct then
    v_alertas := v_alertas || jsonb_build_array('El margen bruto aproximado (' || round((v_ingreso - v_costo) / v_ingreso * 100, 1) || ' %) está por debajo del mínimo configurado (' || v_cfg.alerta_margen_pct || ' %).');
  end if;
  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'documentos_cobrables', v_total, 'tarifa_unitaria', v_unit, 'regla_rango', v_cfg.regla_rango,
    'costo_estimado', v_costo, 'ingreso_adicional', v_ingreso, 'margen_bruto_aprox', v_ingreso - v_costo, 'por_negocio', v_neg,
    'conciliacion', case when v_conc.anio is null then null else jsonb_build_object('documentos_kiai', v_conc.documentos_kiai, 'valor_facturado', v_conc.valor_facturado, 'notas', v_conc.notas) end,
    'alertas', v_alertas, 'integracion_unica', v_cfg.integracion_unica,
    'nota', 'El costo por barbería es analítica interna, no una factura de KIAI a cada barbería. No incluye comprobantes internos ni POS electrónico.');
end $$;
revoke all on function public.fe_consumo_mensual(integer, integer) from public, anon;
grant execute on function public.fe_consumo_mensual(integer, integer) to authenticated;

create or replace function public.fe_conciliacion_registrar(p_anio integer, p_mes integer, p_documentos integer, p_valor numeric, p_notas text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_mes not between 1 and 12 or p_documentos < 0 or p_valor < 0 then raise exception 'DATOS_INVALIDOS'; end if;
  insert into public.fe_consumo_conciliacion (anio, mes, documentos_kiai, valor_facturado, notas, registrado_por) values (p_anio, p_mes, p_documentos, p_valor, p_notas, auth.uid())
  on conflict (anio, mes) do update set documentos_kiai = excluded.documentos_kiai, valor_facturado = excluded.valor_facturado, notas = excluded.notas, registrado_por = auth.uid();
end $$;
revoke all on function public.fe_conciliacion_registrar(integer, integer, integer, numeric, text) from public, anon;
grant execute on function public.fe_conciliacion_registrar(integer, integer, integer, numeric, text) to authenticated;

create or replace function public.fe_config_actualizar(p_alerta_docs integer, p_alerta_margen numeric, p_cuenta_nc boolean, p_produccion_permitida boolean default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if p_alerta_docs < 0 or p_alerta_margen < 0 or p_alerta_margen > 100 then raise exception 'DATOS_INVALIDOS'; end if;
  update public.fe_config set alerta_docs_mes = p_alerta_docs, alerta_margen_pct = p_alerta_margen, cuenta_notas_credito = p_cuenta_nc,
      produccion_permitida = coalesce(p_produccion_permitida, produccion_permitida), updated_at = now(), updated_by = auth.uid() where id;
end $$;
revoke all on function public.fe_config_actualizar(integer, numeric, boolean, boolean) from public, anon;
grant execute on function public.fe_config_actualizar(integer, numeric, boolean, boolean) to authenticated;
