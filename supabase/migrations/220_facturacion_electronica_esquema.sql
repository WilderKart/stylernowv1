-- 220 — Facturación electrónica de los ingresos PROPIOS de StylerNow: esquema, permisos y almacenamiento.
--
-- Emisor: la empresa operadora de StylerNow. Adquirente: la barbería que compra un plan o servicio a StylerNow.
-- Nunca se factura aquí lo que una barbería vende a sus clientes (señas, saldos, propinas, gift cards, membresías, POS).
--
-- La tabla documento_fiscal es a la vez el registro y la COLA fiscal (estado + proximo_intento + lease): un hecho económico = una fila.
-- Nada tributario viene preconfigurado: emisor, resolución, matriz de impuestos y medios de pago nacen SIN aprobar y, mientras
-- estén así, ningún documento se transmite (queda PENDIENTE_CONFIG).
--
-- Zero Trust: RLS en todo; sin escritura para anon/authenticated; el dueño solo lee columnas no sensibles de SUS documentos.
-- Reversión: 220_221_facturacion_REVERSION.sql.txt

begin;
set local lock_timeout = '5s';

create table if not exists public.facturacion_control (
  id boolean primary key default true check (id),
  pausada boolean not null default false,
  pausa_motivo text,
  pausada_at timestamptz,
  exigir_perfil_antes_de_pagar boolean not null default false,
  umbral_pendiente_horas int not null default 12 check (umbral_pendiente_horas between 1 and 168),
  max_intentos int not null default 8 check (max_intentos between 1 and 50),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.facturacion_control (id) values (true) on conflict (id) do nothing;

create table if not exists public.concepto_facturable (
  codigo text primary key check (codigo in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA', 'WHATSAPP_PAQUETE', 'CREDITOS_IA')),
  descripcion text not null,
  codigo_producto text not null,
  unidad text not null default '94',                       -- código DIAN de unidad (94 = unidad)
  tratamiento_iva text check (tratamiento_iva in ('GRAVADO', 'EXENTO', 'EXCLUIDO')),
  tarifa_iva numeric(5,2) check (tarifa_iva between 0 and 100),
  precio_incluye_iva boolean,
  momento_emision text check (momento_emision in ('AL_PAGO', 'AL_CONSUMO')),
  aprobado boolean not null default false,
  aprobado_por text,
  evidencia text,
  vigente_desde date,
  version int not null default 0,
  updated_at timestamptz not null default now(),
  constraint concepto_aprobado_completo check (
    not aprobado or (tratamiento_iva is not null and momento_emision is not null and aprobado_por is not null and evidencia is not null
                     and vigente_desde is not null and (tratamiento_iva <> 'GRAVADO' or (tarifa_iva is not null and tarifa_iva > 0 and precio_incluye_iva is not null))))
);
insert into public.concepto_facturable (codigo, descripcion, codigo_producto) values
  ('PLAN', 'Suscripción al plan de StylerNow', 'SN-PLAN'),
  ('UPGRADE', 'Mejora de plan de StylerNow (prorrata)', 'SN-UPGRADE'),
  ('STAFF_EXTRA', 'Barberos adicionales', 'SN-STAFF'),
  ('SEDE_EXTRA', 'Sedes adicionales', 'SN-SEDE'),
  ('MI_MARCA', 'Complemento Mi Marca', 'SN-MARCA'),
  ('ADS_RECARGA', 'Recarga de publicidad en StylerNow', 'SN-ADS'),
  ('WHATSAPP_PAQUETE', 'Paquete de conversaciones de WhatsApp', 'SN-WA'),
  ('CREDITOS_IA', 'Paquete de créditos de IA', 'SN-IA')
on conflict (codigo) do nothing;

create table if not exists public.concepto_facturable_historial (
  id bigserial primary key, codigo text not null, version int not null, datos jsonb not null, actor_id uuid, created_at timestamptz not null default now()
);

create table if not exists public.medio_pago_fiscal (
  tipo_pasarela text primary key,                          -- payment_type_id de Mercado Pago, o TRANSFERENCIA
  codigo_dian text check (codigo_dian ~ '^([0-9]{1,2}|ZZZ)$'),
  aprobado boolean not null default false,
  aprobado_por text,
  updated_at timestamptz not null default now(),
  constraint medio_aprobado_completo check (not aprobado or (codigo_dian is not null and aprobado_por is not null))
);
insert into public.medio_pago_fiscal (tipo_pasarela) values ('credit_card'), ('debit_card'), ('bank_transfer'), ('account_money'), ('ticket'), ('prepaid_card'), ('TRANSFERENCIA')
on conflict do nothing;

create table if not exists public.emisor_fiscal (
  id uuid primary key default gen_random_uuid(),
  nit text not null check (nit ~ '^[0-9]{6,15}$'),
  dv text not null check (dv ~ '^[0-9]$'),
  razon_social text not null check (length(razon_social) between 3 and 150),
  rut_verificado boolean not null default false,
  rut_verificado_por text,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists emisor_fiscal_activo_uno on public.emisor_fiscal ((activo)) where activo;

create table if not exists public.resolucion_fiscal (
  id uuid primary key default gen_random_uuid(),
  emisor_id uuid not null references public.emisor_fiscal(id),
  entorno text not null check (entorno in ('SANDBOX', 'PRODUCCION')),
  tipo text not null check (tipo in ('FACTURA', 'NOTA_CREDITO')),
  numero_resolucion text not null,
  prefijo text not null default '' check (prefijo ~ '^[A-Z0-9]{0,4}$'),
  desde bigint not null check (desde > 0),
  hasta bigint not null,
  siguiente bigint not null,
  vigente_desde date not null,
  vigente_hasta date not null,
  activa boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (hasta >= desde), check (siguiente >= desde and siguiente <= hasta + 1), check (vigente_hasta >= vigente_desde)
);
create unique index if not exists resolucion_activa_una on public.resolucion_fiscal (emisor_id, entorno, tipo) where activa;
create unique index if not exists resolucion_prefijo_unico on public.resolucion_fiscal (emisor_id, entorno, tipo, numero_resolucion, prefijo);

create table if not exists public.perfil_fiscal_negocio (
  negocio_id uuid primary key references public.negocio(id) on delete cascade,
  tipo_persona text not null check (tipo_persona in ('NATURAL', 'JURIDICA')),
  tipo_documento text not null check (tipo_documento in ('NIT', 'CC', 'CE', 'PASAPORTE', 'PPT')),
  numero text not null check (numero ~ '^[A-Z0-9]{4,16}$'),
  dv text check (dv ~ '^[0-9]$'),
  razon_social text not null check (length(razon_social) between 3 and 150),
  email_facturacion text not null check (email_facturacion ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email_facturacion) <= 150),
  direccion text check (length(direccion) <= 200),
  ciudad_dane text check (ciudad_dane ~ '^[0-9]{5}$'),
  responsabilidad text check (responsabilidad in ('O-13', 'O-15', 'O-23', 'O-47', 'R-99-PN')),
  responsable_iva boolean,
  actualizado_por uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (tipo_documento <> 'NIT' or dv is not null)
);
create table if not exists public.perfil_fiscal_historial (
  id bigserial primary key, negocio_id uuid not null, datos jsonb not null, actor_id uuid, created_at timestamptz not null default now()
);

create table if not exists public.documento_fiscal (
  id uuid primary key default gen_random_uuid(),            -- es el uuid anti-duplicados que se envía al proveedor
  tipo text not null check (tipo in ('FACTURA', 'NOTA_CREDITO')),
  negocio_id uuid not null references public.negocio(id),
  pago_id uuid not null references public.pago(id),
  factura_origen_id uuid references public.documento_fiscal(id),
  reembolso_id uuid,
  entorno text not null check (entorno in ('SANDBOX', 'PRODUCCION')),
  concepto text not null references public.concepto_facturable(codigo),
  total numeric(14,2) not null check (total > 0),
  foto jsonb not null,                                      -- fotografía inmutable de lo vendido y cobrado
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE_DATOS', 'PENDIENTE_CONFIG', 'PENDIENTE', 'EMITIENDO',
    'EN_VALIDACION', 'VALIDADA', 'RECHAZADA', 'INCIERTA', 'REVISION_MANUAL', 'ERROR_NO_RECUPERABLE')),
  motivo_estado text,
  proveedor text check (proveedor in ('matias', 'yabi')),
  emisor_id uuid references public.emisor_fiscal(id),
  resolucion_id uuid references public.resolucion_fiscal(id),
  resolucion_numero text,
  prefijo text,
  numero bigint,
  adquirente jsonb,
  emision jsonb,                                            -- modelo neutral congelado que se transmite
  payload_enviado jsonb,
  respuesta jsonb,
  cufe text,
  proveedor_ref text,
  intentos int not null default 0,
  proximo_intento timestamptz not null default now(),
  lease_token uuid,
  lease_hasta timestamptz,
  transmitido_at timestamptz,
  validada_at timestamptz,
  xml_ruta text, xml_sha256 text, xml_at timestamptz,
  adjunto_ruta text, adjunto_sha256 text, adjunto_at timestamptz,
  pdf_ruta text, pdf_sha256 text, pdf_at timestamptz,
  correo_estado text not null default 'PENDIENTE' check (correo_estado in ('PENDIENTE', 'ENVIANDO', 'ENVIADO', 'ENTREGADO', 'REBOTADO', 'ERROR', 'POR_PROVEEDOR')),
  correo_id text, correo_at timestamptz, correo_intentos int not null default 0, correo_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (tipo = 'FACTURA' or (factura_origen_id is not null and reembolso_id is not null)),
  check (estado <> 'VALIDADA' or cufe is not null)
);
create unique index if not exists documento_factura_por_pago on public.documento_fiscal (pago_id) where tipo = 'FACTURA';
create unique index if not exists documento_nota_por_reembolso on public.documento_fiscal (reembolso_id) where tipo = 'NOTA_CREDITO';
create unique index if not exists documento_numero_unico on public.documento_fiscal (resolucion_id, numero) where numero is not null;
create unique index if not exists documento_cufe_unico on public.documento_fiscal (cufe) where cufe is not null;
create index if not exists documento_cola_idx on public.documento_fiscal (entorno, proximo_intento) where estado in ('PENDIENTE', 'EMITIENDO', 'EN_VALIDACION', 'INCIERTA');
create index if not exists documento_negocio_idx on public.documento_fiscal (negocio_id, created_at desc);
create index if not exists documento_origen_idx on public.documento_fiscal (factura_origen_id) where factura_origen_id is not null;

create table if not exists public.documento_fiscal_evento (
  id bigserial primary key,
  documento_id uuid not null references public.documento_fiscal(id),
  tipo text not null,
  estado_antes text,
  estado_despues text,
  detalle jsonb,
  actor_tipo text not null default 'SISTEMA',
  actor_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists documento_evento_idx on public.documento_fiscal_evento (documento_id, id);

create table if not exists public.reembolso_fiscal (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references public.pago(id),
  negocio_id uuid not null references public.negocio(id),
  origen text not null check (origen in ('MERCADOPAGO', 'ADMIN')),
  referencia text not null check (length(referencia) between 1 and 120),
  monto numeric(14,2) not null check (monto > 0),
  estado text not null check (estado in ('SOLICITADO', 'CONFIRMADO', 'RECHAZADO', 'INCIERTO')),
  motivo text,
  actor_id uuid,
  confirmado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pago_id, origen, referencia)
);

alter table public.documento_fiscal add column if not exists archivos_intentos int not null default 0;
-- sin_documento: el proveedor o la DIAN confirmaron que ese envío no dejó documento válido. regenerar: reconstruir tras confirmarlo.
alter table public.documento_fiscal add column if not exists sin_documento boolean not null default false;
alter table public.documento_fiscal add column if not exists regenerar boolean not null default false;
alter table public.documento_fiscal add column if not exists correo_solicitud int not null default 0;
alter table public.documento_fiscal add column if not exists reintegros_revisados_at timestamptz;
-- true: proveedor_ref lo tecleó una persona y el proveedor aún no lo ha confirmado.
alter table public.documento_fiscal add column if not exists ref_manual boolean not null default false;
alter table public.documento_fiscal add column if not exists archivos_intento_at timestamptz;
alter table public.facturacion_control add column if not exists canal_correo text not null default 'ninguno' check (canal_correo in ('ninguno', 'resend', 'proveedor'));
-- Un consecutivo no se repite aunque se registre otra fila de resolución con el mismo prefijo.
create unique index if not exists documento_consecutivo_global on public.documento_fiscal (emisor_id, entorno, tipo, prefijo, numero) where numero is not null;
create index if not exists documento_concepto_idx on public.documento_fiscal (concepto);
create index if not exists documento_emisor_idx on public.documento_fiscal (emisor_id);
create index if not exists reembolso_fiscal_negocio_idx on public.reembolso_fiscal (negocio_id);

drop trigger if exists trg_documento_evento_inmutable on public.documento_fiscal_evento;
create trigger trg_documento_evento_inmutable before update or delete on public.documento_fiscal_evento
  for each row execute function public.trg_fila_inmutable();
drop trigger if exists trg_perfil_historial_inmutable on public.perfil_fiscal_historial;
create trigger trg_perfil_historial_inmutable before update or delete on public.perfil_fiscal_historial
  for each row execute function public.trg_fila_inmutable();
drop trigger if exists trg_concepto_historial_inmutable on public.concepto_facturable_historial;
create trigger trg_concepto_historial_inmutable before update or delete on public.concepto_facturable_historial
  for each row execute function public.trg_fila_inmutable();

-- Un documento validado es definitivo, la foto no cambia, el número asignado no se mueve y nada se borra.
create or replace function public.trg_documento_fiscal_proteger()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if current_user in ('postgres', 'supabase_admin') and old.numero is null then return old; end if;
    raise exception 'REGISTRO_INMUTABLE: DELETE en documento_fiscal';
  end if;
  if new.tipo is distinct from old.tipo or new.pago_id is distinct from old.pago_id or new.negocio_id is distinct from old.negocio_id
     or new.total is distinct from old.total or new.foto is distinct from old.foto or new.entorno is distinct from old.entorno
     or new.factura_origen_id is distinct from old.factura_origen_id or new.reembolso_id is distinct from old.reembolso_id then
    raise exception 'DOCUMENTO_CAMPO_INMUTABLE';
  end if;
  if old.numero is not null and (new.numero is distinct from old.numero or new.prefijo is distinct from old.prefijo or new.resolucion_id is distinct from old.resolucion_id)
     -- Única salida: fiscal_admin_liberar_numero (auditada) deja el documento SIN número; nunca lo cambia por otro directamente.
     and not (new.numero is null and old.estado <> 'VALIDADA' and (old.sin_documento or old.transmitido_at is null)
              and coalesce(current_setting('stylernow.liberar_numero', true), '') = old.id::text) then
    raise exception 'DOCUMENTO_NUMERO_INMUTABLE';
  end if;
  if old.transmitido_at is not null and new.proveedor is distinct from old.proveedor then
    raise exception 'DOCUMENTO_PROVEEDOR_INMUTABLE';
  end if;
  if old.estado = 'VALIDADA' and (new.estado <> 'VALIDADA' or new.cufe is distinct from old.cufe or new.emision is distinct from old.emision) then
    raise exception 'DOCUMENTO_VALIDADO_INMUTABLE';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.trg_documento_fiscal_proteger() from public, anon, authenticated;
drop trigger if exists trg_documento_fiscal_proteger on public.documento_fiscal;
create trigger trg_documento_fiscal_proteger before update or delete on public.documento_fiscal
  for each row execute function public.trg_documento_fiscal_proteger();

-- ── Permisos ─────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['facturacion_control', 'concepto_facturable', 'concepto_facturable_historial', 'medio_pago_fiscal', 'emisor_fiscal',
                           'resolucion_fiscal', 'perfil_fiscal_negocio', 'perfil_fiscal_historial', 'documento_fiscal', 'documento_fiscal_evento', 'reembolso_fiscal'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_supersu', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_supersu())', t || '_supersu', t);
    if t <> 'documento_fiscal' then execute format('grant select on public.%I to authenticated', t); end if;
  end loop;
end $$;
revoke all on sequence public.concepto_facturable_historial_id_seq, public.perfil_fiscal_historial_id_seq, public.documento_fiscal_evento_id_seq from public, anon, authenticated;

-- El dueño (y solo el dueño: is_barberia_de) lee su perfil y sus documentos; staff, barberos y clientes no.
drop policy if exists perfil_fiscal_dueno on public.perfil_fiscal_negocio;
create policy perfil_fiscal_dueno on public.perfil_fiscal_negocio for select to authenticated using (coalesce(public.is_barberia_de(negocio_id), false));
drop policy if exists documento_fiscal_dueno on public.documento_fiscal;
create policy documento_fiscal_dueno on public.documento_fiscal for select to authenticated using (coalesce(public.is_barberia_de(negocio_id), false));
-- Columnas visibles con sesión: sin payload, respuesta, rutas de archivos ni datos internos. La consola usa el servidor tras requireSuperSU.
grant select (id, tipo, negocio_id, pago_id, factura_origen_id, entorno, concepto, total, estado, prefijo, numero, cufe, correo_estado,
              correo_at, validada_at, xml_at, adjunto_at, pdf_at, created_at) on public.documento_fiscal to authenticated;

-- ── Almacenamiento privado: sin políticas para anon/authenticated → solo el servidor (service_role) lee y escribe. ──
insert into storage.buckets (id, name, public) values ('documentos-fiscales', 'documentos-fiscales', false)
on conflict (id) do update set public = false;

commit;
