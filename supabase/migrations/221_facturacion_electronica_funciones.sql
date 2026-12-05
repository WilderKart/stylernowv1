-- 221 — Facturación: clasificación, encolado, worker (lease), notas crédito, correo y administración.
--
-- Garantías: el trigger sobre `pago` nunca hace fallar la aprobación; un cobro = una factura (índice único); el número y el uuid se
-- fijan ANTES de transmitir; un envío de resultado desconocido pasa a INCIERTA y solo se consulta; un reembolso confirmado = una nota.
--
-- Zero Trust: SECURITY DEFINER; funciones de sistema solo service_role; funciones de panel comprueban is_supersu()/dueño dentro.
-- Reversión: 220_221_facturacion_REVERSION.sql.txt

begin;
set local lock_timeout = '5s';

-- ── Historial inmutable de estados ──────────────────────────────────────
create or replace function public.trg_documento_fiscal_evento()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.estado is distinct from old.estado then
    insert into public.documento_fiscal_evento (documento_id, tipo, estado_antes, estado_despues, detalle, actor_tipo, actor_id)
    values (new.id, case when tg_op = 'INSERT' then 'CREADO' else 'ESTADO' end,
            case when tg_op = 'INSERT' then null else old.estado end, new.estado,
            jsonb_strip_nulls(jsonb_build_object('motivo', new.motivo_estado, 'intentos', new.intentos)),
            case when auth.uid() is null then 'SISTEMA' else 'USUARIO' end, auth.uid());
  end if;
  return null;
end $$;
revoke all on function public.trg_documento_fiscal_evento() from public, anon, authenticated;
drop trigger if exists trg_documento_fiscal_evento on public.documento_fiscal;
create trigger trg_documento_fiscal_evento after insert or update on public.documento_fiscal
  for each row execute function public.trg_documento_fiscal_evento();

-- ── Clasificación: lista explícita de conceptos facturables ──────────────
create or replace function public._fiscal_concepto(p public.pago)
returns text language sql immutable set search_path = public as $$
  select case
    when not public._pago_es_ingreso_stylernow(p) then null
    when coalesce(p.pasarela, '') not in ('MERCADOPAGO', 'MERCADO_PAGO', 'TRANSFERENCIA') then null
    when p.tipo::text = 'PAQUETE_CREDITOS_IA' then 'CREDITOS_IA'
    when p.tipo::text = 'PAQUETE_CONVERSACIONES_WHATSAPP' then 'WHATSAPP_PAQUETE'
    when p.metadata->>'concepto' in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA') then p.metadata->>'concepto'
    -- Mejoras creadas antes de la 219: no llevaban concepto, solo el plan de destino.
    when p.tipo::text = 'SUSCRIPCION' and p.metadata->>'concepto' is null and p.metadata->>'plan_codigo_nuevo' is not null then 'UPGRADE'
    else null end
$$;
revoke all on function public._fiscal_concepto(public.pago) from public, anon, authenticated;

create or replace function public.fiscal_encolar_pago(p_pago_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare p public.pago; v_concepto text; v_id uuid; v_pais text; v_estado text := 'PENDIENTE'; v_motivo text; v_tipo_pasarela text;
begin
  select * into p from public.pago where id = p_pago_id;
  if not found or p.estado <> 'APROBADO' or p.monto <= 0 or p.id_transaccion_pasarela is null then return null; end if;
  if not public._pago_es_ingreso_stylernow(p) then return null; end if;
  v_concepto := public._fiscal_concepto(p);
  if v_concepto is null or p.entorno is null or p.entorno not in ('SANDBOX', 'PRODUCCION') then
    insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
    select 'pago', p.id, 'FISCAL_NO_CLASIFICADO', 'SISTEMA', p.negocio_id,
           jsonb_build_object('tipo', p.tipo, 'concepto', p.metadata->>'concepto', 'entorno', p.entorno, 'pasarela', p.pasarela)
    where not exists (select 1 from public.evento_auditoria e where e.entidad_id = p.id and e.accion = 'FISCAL_NO_CLASIFICADO');
    return null;
  end if;
  select coalesce(s.pais_codigo, n.pais_codigo, 'CO') into v_pais
    from public.negocio n left join public.suscripcion s on s.negocio_id = n.id where n.id = p.negocio_id;
  if coalesce(v_pais, 'CO') <> 'CO' then v_estado := 'REVISION_MANUAL'; v_motivo := 'ADQUIRENTE_FUERA_DE_COLOMBIA'; end if;

  -- Un medio de pago no previsto aparece en la consola, sin aprobar, para que el contador lo clasifique.
  v_tipo_pasarela := case when p.pasarela = 'TRANSFERENCIA' then 'TRANSFERENCIA'
                          else left(coalesce(nullif(p.payload_pasarela->>'payment_type_id', ''), 'DESCONOCIDO'), 40) end;
  insert into public.medio_pago_fiscal (tipo_pasarela) values (v_tipo_pasarela) on conflict do nothing;

  insert into public.documento_fiscal (tipo, negocio_id, pago_id, entorno, concepto, total, estado, motivo_estado, foto)
  values ('FACTURA', p.negocio_id, p.id, p.entorno, v_concepto, p.monto, v_estado, v_motivo,
          jsonb_build_object('concepto', v_concepto, 'monto', p.monto, 'moneda', 'COP', 'pais', v_pais,
                             'metadata', coalesce(p.metadata, '{}'::jsonb), 'pasarela', p.pasarela,
                             'tipo_pasarela', v_tipo_pasarela,
                             'id_transaccion', p.id_transaccion_pasarela, 'pagado_at', coalesce(p.procesado_at, now())))
  on conflict (pago_id) where tipo = 'FACTURA' do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from public.documento_fiscal where pago_id = p.id and tipo = 'FACTURA'; end if;
  return v_id;
end $$;
revoke all on function public.fiscal_encolar_pago(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_encolar_pago(uuid) to service_role;

create or replace function public.trg_pago_encolar_fiscal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.fiscal_encolar_pago(new.id);
  exception when others then
    -- Un fallo del sistema fiscal nunca revierte el pago ni la activación. La conciliación (fiscal_conciliar) lo recupera.
    begin
      insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
      values ('pago', new.id, 'FISCAL_ENCOLADO_FALLIDO', 'SISTEMA', new.negocio_id, jsonb_build_object('sqlstate', sqlstate));
    exception when others then null;
    end;
  end;
  return null;
end $$;
revoke all on function public.trg_pago_encolar_fiscal() from public, anon, authenticated;
-- "zz": corre después de trg_pago_plan_activar (los triggers AFTER se ejecutan en orden alfabético).
drop trigger if exists trg_pago_zz_fiscal on public.pago;
create trigger trg_pago_zz_fiscal after insert or update of estado on public.pago
  for each row when (new.estado = 'APROBADO') execute function public.trg_pago_encolar_fiscal();

-- Red de seguridad: cobros aprobados DESPUÉS de instalar el módulo que no quedaron encolados. No factura histórico.
alter table public.facturacion_control add column if not exists activo_desde timestamptz not null default now();
create or replace function public.fiscal_conciliar(p_limite int default 100)
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_desde timestamptz;
begin
  select activo_desde into v_desde from public.facturacion_control where id;
  for r in
    select p.id from public.pago p
     where p.estado = 'APROBADO' and coalesce(p.procesado_at, p.created_at) >= v_desde and public._fiscal_concepto(p) is not null
       and p.entorno is not null
       and not exists (select 1 from public.documento_fiscal d where d.pago_id = p.id and d.tipo = 'FACTURA')
     order by p.created_at desc
     limit least(greatest(coalesce(p_limite, 100), 1), 500)
  loop
    if public.fiscal_encolar_pago(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.fiscal_conciliar(int) from public, anon, authenticated;
grant execute on function public.fiscal_conciliar(int) to service_role;

-- ── Perfil fiscal del adquirente ─────────────────────────────────────────
create or replace function public.fiscal_nit_dv(p_numero text)
returns text language plpgsql immutable set search_path = public as $$
declare v_pesos int[] := array[3,7,13,17,19,23,29,37,41,43,47,53,59,67,71]; v_suma bigint := 0; i int; n int; r int;
begin
  if p_numero is null or p_numero !~ '^[0-9]{4,15}$' then return null; end if;
  n := length(p_numero);
  for i in 1..n loop v_suma := v_suma + substr(p_numero, n - i + 1, 1)::int * v_pesos[i]; end loop;
  r := v_suma % 11;
  return (case when r in (0, 1) then r else 11 - r end)::text;
end $$;
revoke all on function public.fiscal_nit_dv(text) from public, anon, authenticated;
grant execute on function public.fiscal_nit_dv(text) to authenticated, service_role;

create or replace function public.perfil_fiscal_guardar(p_negocio_id uuid, p jsonb)
returns public.perfil_fiscal_negocio language plpgsql security definer set search_path = public as $$
declare v public.perfil_fiscal_negocio; v_tp text; v_td text; v_num text; v_dv text; v_rs text; v_mail text;
begin
  if auth.uid() is null or not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  v_tp := upper(coalesce(p->>'tipo_persona', ''));
  v_td := upper(coalesce(p->>'tipo_documento', ''));
  v_num := upper(regexp_replace(coalesce(p->>'numero', ''), '[^A-Za-z0-9]', '', 'g'));
  v_dv := nullif(btrim(coalesce(p->>'dv', '')), '');
  v_rs := btrim(regexp_replace(coalesce(p->>'razon_social', ''), '\s+', ' ', 'g'));
  v_mail := lower(btrim(coalesce(p->>'email_facturacion', '')));
  if v_tp not in ('NATURAL', 'JURIDICA') then raise exception 'TIPO_PERSONA_INVALIDO'; end if;
  if v_td not in ('NIT', 'CC', 'CE', 'PASAPORTE', 'PPT') then raise exception 'TIPO_DOCUMENTO_INVALIDO'; end if;
  if v_tp = 'JURIDICA' and v_td <> 'NIT' then raise exception 'PERSONA_JURIDICA_REQUIERE_NIT'; end if;
  if v_num !~ '^[A-Z0-9]{4,16}$' then raise exception 'NUMERO_INVALIDO'; end if;
  if v_td = 'NIT' then
    if public.fiscal_nit_dv(v_num) is null or v_dv is null or v_dv <> public.fiscal_nit_dv(v_num) then raise exception 'DIGITO_VERIFICACION_INVALIDO'; end if;
  else
    v_dv := null;
  end if;
  if length(v_rs) < 3 then raise exception 'RAZON_SOCIAL_REQUERIDA'; end if;
  if v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'CORREO_INVALIDO'; end if;
  if nullif(p->>'ciudad_dane', '') is not null and p->>'ciudad_dane' !~ '^[0-9]{5}$' then raise exception 'CIUDAD_DANE_INVALIDA'; end if;

  insert into public.perfil_fiscal_negocio as t (negocio_id, tipo_persona, tipo_documento, numero, dv, razon_social, email_facturacion,
    direccion, ciudad_dane, responsabilidad, responsable_iva, actualizado_por)
  values (p_negocio_id, v_tp, v_td, v_num, v_dv, left(v_rs, 150), left(v_mail, 150), nullif(btrim(coalesce(p->>'direccion', '')), ''),
    nullif(p->>'ciudad_dane', ''), nullif(p->>'responsabilidad', ''), (p->>'responsable_iva')::boolean, auth.uid())
  on conflict (negocio_id) do update set tipo_persona = excluded.tipo_persona, tipo_documento = excluded.tipo_documento,
    numero = excluded.numero, dv = excluded.dv, razon_social = excluded.razon_social, email_facturacion = excluded.email_facturacion,
    direccion = excluded.direccion, ciudad_dane = excluded.ciudad_dane, responsabilidad = excluded.responsabilidad,
    responsable_iva = excluded.responsable_iva, actualizado_por = auth.uid(), updated_at = now()
  returning * into v;
  insert into public.perfil_fiscal_historial (negocio_id, datos, actor_id) values (p_negocio_id, to_jsonb(v), auth.uid());
  update public.documento_fiscal set estado = 'PENDIENTE', motivo_estado = null, proximo_intento = now()
   where negocio_id = p_negocio_id and estado = 'PENDIENTE_DATOS';
  return v;
end $$;
revoke all on function public.perfil_fiscal_guardar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.perfil_fiscal_guardar(uuid, jsonb) to authenticated;

-- Para el servidor, antes de abrir el checkout de un cobro de StylerNow.
create or replace function public.fiscal_pago_puede_cobrarse(p_pago_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select not (c.exigir_perfil_antes_de_pagar and public._pago_es_ingreso_stylernow(p)
                -- La facturación (y el formulario del perfil) es solo para Colombia en esta fase.
                and coalesce((select s.pais_codigo from public.suscripcion s where s.negocio_id = p.negocio_id),
                             (select n.pais_codigo from public.negocio n where n.id = p.negocio_id), 'CO') = 'CO'
                and not exists (select 1 from public.perfil_fiscal_negocio f where f.negocio_id = p.negocio_id))
      from public.pago p cross join public.facturacion_control c where p.id = p_pago_id), true)
$$;
revoke all on function public.fiscal_pago_puede_cobrarse(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_pago_puede_cobrarse(uuid) to service_role;

-- ── Worker ───────────────────────────────────────────────────────────────
create or replace function public.fiscal_tomar(p_proveedor text, p_entorno text, p_limite int default 10, p_lease_seg int default 120)
returns setof public.documento_fiscal language plpgsql security definer set search_path = public as $$
begin
  if p_proveedor not in ('matias', 'yabi') or p_entorno not in ('SANDBOX', 'PRODUCCION') then raise exception 'PARAMETRO_INVALIDO'; end if;
  -- Worker caído: si ya había empezado a transmitir, el resultado es INCIERTO; si no, vuelve a la cola.
  update public.documento_fiscal set estado = case when transmitido_at is null then 'PENDIENTE' else 'INCIERTA' end,
         motivo_estado = 'LEASE_VENCIDO', lease_token = null, lease_hasta = null, proximo_intento = now()
   where estado = 'EMITIENDO' and lease_hasta < now() and entorno = p_entorno;
  if exists (select 1 from public.facturacion_control where id and pausada) then return; end if;
  return query
    with c as (
      select d.id from public.documento_fiscal d
       where d.entorno = p_entorno and d.estado in ('PENDIENTE', 'EN_VALIDACION', 'INCIERTA')
         and d.proximo_intento <= now() and (d.lease_hasta is null or d.lease_hasta < now())
         and (d.proveedor is null or d.proveedor = p_proveedor)          -- nunca se cambia de proveedor a mitad de un documento
         and (d.tipo = 'FACTURA' or exists (select 1 from public.documento_fiscal f where f.id = d.factura_origen_id and f.estado = 'VALIDADA' and f.proveedor = p_proveedor))
       order by d.proximo_intento
       limit least(greatest(coalesce(p_limite, 10), 1), 50)
       for update skip locked)
    update public.documento_fiscal d set lease_token = gen_random_uuid(), lease_hasta = now() + make_interval(secs => least(greatest(p_lease_seg, 30), 600))
      from c where d.id = c.id
    returning d.*;
end $$;
revoke all on function public.fiscal_tomar(text, text, int, int) from public, anon, authenticated;
grant execute on function public.fiscal_tomar(text, text, int, int) to service_role;

create or replace function public._fiscal_detener(p_id uuid, p_estado text, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.documento_fiscal set estado = p_estado, motivo_estado = p_motivo, lease_token = null, lease_hasta = null,
         proximo_intento = now() + interval '1 hour' where id = p_id;
  return jsonb_build_object('ok', false, 'estado', p_estado, 'motivo', p_motivo);
end $$;
revoke all on function public._fiscal_detener(uuid, text, text) from public, anon, authenticated;

-- Congela el modelo NEUTRAL a transmitir y reserva el número. Idempotente: si ya hay número, se reutiliza.
drop function if exists public.fiscal_preparar(uuid, uuid, text);
-- p_reservar = false: arma el modelo sin consumir número ni fijar proveedor, para comprobar que el adaptador puede traducirlo.
create or replace function public.fiscal_preparar(p_id uuid, p_lease uuid, p_proveedor text, p_reservar boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d public.documento_fiscal; c public.concepto_facturable; e public.emisor_fiscal; r public.resolucion_fiscal; f public.perfil_fiscal_negocio;
  o public.documento_fiscal; v_medio text; v_base numeric; v_iva numeric; v_tarifa numeric := 0; v_cant int; v_unit numeric; v_desc text;
  v_meta jsonb; v_desde timestamptz; v_hasta timestamptz; v_num bigint; v_hoy date := (now() at time zone 'America/Bogota')::date; v_em jsonb;
  v_adq jsonb;
begin
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found or d.lease_token is distinct from p_lease or d.estado <> 'PENDIENTE' then raise exception 'LEASE_INVALIDO'; end if;

  -- Ya preparada (posible envío previo): se reenvía EXACTAMENTE lo mismo. Solo una corrección explícita la regenera.
  if d.emision is not null and d.numero is not null then
    select * into r from public.resolucion_fiscal where id = d.resolucion_id;
    if not r.activa or v_hoy < r.vigente_desde or v_hoy > r.vigente_hasta then
      return public._fiscal_detener(d.id, 'REVISION_MANUAL', 'RESOLUCION_DEL_NUMERO_NO_VIGENTE');
    end if;
    if p_reservar then
      update public.documento_fiscal set estado = 'EMITIENDO', motivo_estado = null where id = d.id;
    end if;
    return jsonb_build_object('ok', true, 'emision', d.emision);
  end if;

  if d.tipo = 'FACTURA' and coalesce(d.foto->>'pais', 'CO') <> 'CO' then
    return public._fiscal_detener(d.id, 'REVISION_MANUAL', 'ADQUIRENTE_FUERA_DE_COLOMBIA');
  end if;

  select * into c from public.concepto_facturable where codigo = d.concepto;
  -- Una nota corrige la factura: usa SU línea y tratamiento, no la matriz vigente.
  if d.tipo = 'NOTA_CREDITO' then
    select * into o from public.documento_fiscal where id = d.factura_origen_id;
    if o.estado is distinct from 'VALIDADA' then return public._fiscal_detener(d.id, 'REVISION_MANUAL', 'FACTURA_ORIGEN_NO_VALIDADA'); end if;
    c.aprobado := true; c.vigente_desde := v_hoy; c.momento_emision := 'AL_PAGO'; c.precio_incluye_iva := true;
    c.tratamiento_iva := o.emision->'lineas'->0->>'tratamiento_iva';
    c.tarifa_iva := (o.emision->'lineas'->0->>'tarifa_iva')::numeric;
    c.codigo_producto := o.emision->'lineas'->0->>'codigo';
    c.unidad := o.emision->'lineas'->0->>'unidad';
    c.version := (o.emision->>'concepto_version')::int;
  end if;
  if not c.aprobado or c.vigente_desde > v_hoy then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'CONCEPTO_SIN_APROBACION_CONTABLE'); end if;
  if c.momento_emision <> 'AL_PAGO' then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'EMISION_AL_CONSUMO_NO_IMPLEMENTADA'); end if;
  if c.tratamiento_iva = 'GRAVADO' and not coalesce(c.precio_incluye_iva, false) then
    return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'COBRO_NO_INCLUYE_IVA_NO_CONCILIA');
  end if;
  select m.codigo_dian into v_medio from public.medio_pago_fiscal m where m.tipo_pasarela = d.foto->>'tipo_pasarela' and m.aprobado;
  if d.tipo = 'FACTURA' and v_medio is null then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'MEDIO_DE_PAGO_SIN_APROBACION'); end if;
  select * into e from public.emisor_fiscal where activo and rut_verificado;
  if not found then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'EMISOR_SIN_VERIFICAR'); end if;

  if d.numero is not null then
    select * into r from public.resolucion_fiscal where id = d.resolucion_id;
    if not r.activa or v_hoy < r.vigente_desde or v_hoy > r.vigente_hasta then
      return public._fiscal_detener(d.id, 'REVISION_MANUAL', 'RESOLUCION_DEL_NUMERO_NO_VIGENTE');
    end if;
  else
    select * into r from public.resolucion_fiscal where emisor_id = e.id and entorno = d.entorno and tipo = d.tipo and activa for update;
    if not found then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'SIN_RESOLUCION_ACTIVA'); end if;
    if v_hoy < r.vigente_desde or v_hoy > r.vigente_hasta then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'RESOLUCION_VENCIDA_O_NO_VIGENTE'); end if;
    if r.siguiente > r.hasta then return public._fiscal_detener(d.id, 'PENDIENTE_CONFIG', 'NUMERACION_AGOTADA'); end if;
  end if;

  if d.tipo = 'FACTURA' then
    select * into f from public.perfil_fiscal_negocio where negocio_id = d.negocio_id;
    if not found then return public._fiscal_detener(d.id, 'PENDIENTE_DATOS', 'FALTA_PERFIL_FISCAL'); end if;
    v_adq := jsonb_build_object('tipo_persona', f.tipo_persona, 'tipo_documento', f.tipo_documento, 'numero', f.numero, 'dv', f.dv,
      'razon_social', f.razon_social, 'email', f.email_facturacion, 'direccion', f.direccion, 'ciudad_dane', f.ciudad_dane,
      'responsabilidad', f.responsabilidad, 'responsable_iva', f.responsable_iva);
  else
    v_adq := o.adquirente;
    v_medio := o.emision->>'medio_pago_dian';
  end if;

  -- El cobro es el total fiscal: nunca se recalcula con precios vigentes.
  if c.tratamiento_iva = 'GRAVADO' then v_tarifa := c.tarifa_iva; end if;
  v_base := round(d.total / (1 + v_tarifa / 100), 2);
  v_iva := d.total - v_base;

  if d.tipo = 'FACTURA' then
    v_meta := d.foto->'metadata';
    begin v_cant := coalesce((v_meta->>'cantidad')::int, (v_meta->>'unidades')::int, 1); exception when others then v_cant := 1; end;
    if v_cant < 1 or mod(v_base * 100, v_cant) <> 0 then v_cant := 1; end if;
    if d.concepto = 'PLAN' then
      select (a.payload_despues->>'periodo_desde')::timestamptz, (a.payload_despues->>'periodo_hasta')::timestamptz into v_desde, v_hasta
        from public.evento_auditoria a where a.accion = 'PLAN_PAGADO' and a.payload_despues->>'pago_id' = d.pago_id::text limit 1;
    elsif d.concepto = 'STAFF_EXTRA' then
      select a.periodo_desde, a.periodo_hasta into v_desde, v_hasta from public.adicional_cobro a where a.pago_id = d.pago_id limit 1;
    elsif d.concepto = 'UPGRADE' then
      v_desde := (d.foto->>'pagado_at')::timestamptz;
      begin v_hasta := (v_meta->>'periodo_hasta')::timestamptz; exception when others then v_hasta := null; end;
    end if;
    v_desc := c.descripcion
      || coalesce(' — plan ' || initcap(v_meta->>'plan_codigo_nuevo'), '')
      || case when v_meta->>'ciclo' = 'ANUAL' then ' (anual)' when d.concepto = 'PLAN' then ' (mensual)' else '' end
      || case when d.concepto in ('STAFF_EXTRA', 'SEDE_EXTRA') then coalesce(' x ' || coalesce(v_meta->>'cantidad', v_meta->>'unidades'), '') else '' end
      || case when coalesce((v_meta->'foto'->>'descuento_fundador_pct')::numeric, 0) > 0
              then ' · precio con descuento fundador ' || (v_meta->'foto'->>'descuento_fundador_pct') || ' %' else '' end;
  else
    v_cant := 1;
    v_desc := case d.foto->>'motivo' when 'ANULACION' then 'Anulación de ' else 'Devolución parcial de ' end || (o.emision->'lineas'->0->>'descripcion');
  end if;
  v_unit := round(v_base / v_cant, 2);

  if d.numero is null and not p_reservar then
    v_num := r.siguiente;
  elsif d.numero is null then
    v_num := r.siguiente;
    update public.resolucion_fiscal set siguiente = siguiente + 1, updated_at = now() where id = r.id;
  else
    v_num := d.numero;
  end if;

  v_em := jsonb_build_object(
    'uuid', d.id, 'tipo', d.tipo, 'entorno', d.entorno, 'prefijo', r.prefijo, 'numero', v_num, 'resolucion', r.numero_resolucion,
    'fecha', to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD'), 'hora', to_char(now() at time zone 'America/Bogota', 'HH24:MI:SS'),
    'moneda', 'COP',
    'emisor', jsonb_build_object('nit', e.nit, 'dv', e.dv, 'razon_social', e.razon_social),
    'adquirente', v_adq,
    'lineas', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'codigo', c.codigo_producto, 'descripcion', v_desc, 'unidad', c.unidad, 'cantidad', v_cant, 'precio_unitario', v_unit, 'base', v_base,
      'tratamiento_iva', c.tratamiento_iva, 'tarifa_iva', v_tarifa, 'impuesto', v_iva,
      'periodo_desde', v_desde, 'periodo_hasta', v_hasta))),
    'totales', jsonb_build_object('base', v_base, 'impuesto', v_iva, 'total', d.total),
    'medio_pago_dian', v_medio,
    'referencia', jsonb_build_object('pago_id', d.pago_id, 'transaccion', d.foto->>'id_transaccion'),
    'concepto_version', c.version);
  if d.tipo = 'NOTA_CREDITO' then
    v_em := v_em || jsonb_build_object('nota', jsonb_build_object('motivo', d.foto->>'motivo',
      'factura', jsonb_build_object('prefijo', o.prefijo, 'numero', o.numero, 'cufe', o.cufe, 'fecha', o.emision->>'fecha', 'proveedor_ref', o.proveedor_ref)));
  end if;

  if not p_reservar then return jsonb_build_object('ok', true, 'emision', v_em); end if;

  update public.documento_fiscal set estado = 'EMITIENDO', motivo_estado = null, proveedor = p_proveedor, emisor_id = e.id,
         resolucion_id = r.id, resolucion_numero = r.numero_resolucion, prefijo = r.prefijo, numero = v_num, adquirente = v_adq, emision = v_em
   where id = d.id;
  return jsonb_build_object('ok', true, 'emision', v_em);
end $$;
revoke all on function public.fiscal_preparar(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.fiscal_preparar(uuid, uuid, text, boolean) to service_role;

-- Se marca ANTES de llamar al proveedor: si el proceso muere, el documento queda INCIERTO y no se reenvía a ciegas.
create or replace function public.fiscal_marcar_transmision(p_id uuid, p_lease uuid, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.documento_fiscal set transmitido_at = now(), payload_enviado = p_payload, intentos = intentos + 1, sin_documento = false, regenerar = false
   where id = p_id and lease_token = p_lease and estado = 'EMITIENDO';
  if not found then raise exception 'LEASE_INVALIDO'; end if;
end $$;
revoke all on function public.fiscal_marcar_transmision(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fiscal_marcar_transmision(uuid, uuid, jsonb) to service_role;

create or replace function public.fiscal_generar_notas(p_pago_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare f public.documento_fiscal; r public.reembolso_fiscal; v_usado numeric; n int := 0;
begin
  select * into f from public.documento_fiscal where pago_id = p_pago_id and tipo = 'FACTURA' for update;
  if not found or f.estado <> 'VALIDADA' then return 0; end if;           -- sin factura validada no hay nota
  for r in select * from public.reembolso_fiscal x where x.pago_id = p_pago_id and x.estado = 'CONFIRMADO'
              and not exists (select 1 from public.documento_fiscal d where d.reembolso_id = x.id) order by x.created_at, x.id
  loop
    select coalesce(sum(total), 0) into v_usado from public.documento_fiscal where factura_origen_id = f.id and tipo = 'NOTA_CREDITO';
    if v_usado + r.monto > f.total then
      perform public.pago_revision_abrir(p_pago_id, 'REEMBOLSO_EXCEDE', r.referencia,
        jsonb_build_object('facturado', f.total, 'ya_acreditado', v_usado, 'reembolso', r.monto));
      continue;
    end if;
    insert into public.documento_fiscal (tipo, negocio_id, pago_id, factura_origen_id, reembolso_id, entorno, concepto, total, foto, proveedor)
    values ('NOTA_CREDITO', f.negocio_id, f.pago_id, f.id, r.id, f.entorno, f.concepto, r.monto,
            jsonb_build_object('motivo', case when v_usado = 0 and r.monto = f.total then 'ANULACION' else 'DEVOLUCION_PARCIAL' end,
                               'referencia_reembolso', r.referencia, 'origen', r.origen, 'detalle', r.motivo), f.proveedor)
    on conflict (reembolso_id) where tipo = 'NOTA_CREDITO' do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.fiscal_generar_notas(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_generar_notas(uuid) to service_role;

create or replace function public.fiscal_resultado(p_id uuid, p_lease uuid, p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal; v_estado text := p->>'estado'; v_max int; v_seg numeric;
  v_consulta boolean; v_sin boolean; v_regen boolean;
begin
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if d.estado = 'VALIDADA' then return 'VALIDADA'; end if;                  -- una respuesta tardía nunca degrada
  if d.lease_token is distinct from p_lease then raise exception 'LEASE_INVALIDO'; end if;
  if v_estado not in ('VALIDADA', 'RECHAZADA', 'EN_VALIDACION', 'INCIERTA', 'REVISION_MANUAL', 'ERROR_NO_RECUPERABLE', 'PENDIENTE') then
    raise exception 'ESTADO_INVALIDO';
  end if;
  if v_estado = 'VALIDADA' and nullif(p->>'cufe', '') is null then raise exception 'CUFE_REQUERIDO'; end if;
  -- v_consulta: la respuesta viene de consultar un envío anterior. "PENDIENTE" ahí significa que el proveedor no lo tiene.
  v_consulta := d.estado in ('EN_VALIDACION', 'INCIERTA');
  v_sin := case
    when coalesce((p->>'sin_documento')::boolean, false) or v_estado = 'RECHAZADA' or (v_consulta and v_estado = 'PENDIENTE') then true
    when v_consulta and v_estado <> 'INCIERTA' then false
    else d.sin_documento end;
  v_regen := d.regenerar and v_consulta and v_estado = 'PENDIENTE';
  if v_regen then
    insert into public.documento_fiscal_evento (documento_id, tipo, detalle)
    values (d.id, 'EMISION_ANTERIOR', jsonb_build_object('emision', d.emision, 'payload', d.payload_enviado, 'cufe', d.cufe));
  end if;
  select max_intentos into v_max from public.facturacion_control where id;
  if v_estado in ('PENDIENTE', 'INCIERTA', 'EN_VALIDACION') then
    if d.intentos >= v_max and v_estado <> 'EN_VALIDACION' then v_estado := 'REVISION_MANUAL'; end if;
  end if;
  begin v_seg := (p->>'reintentar_en_seg')::numeric; exception when others then v_seg := null; end;
  v_seg := coalesce(v_seg, least(60 * power(2, least(d.intentos, 8)), 21600)) * (1 + random() * 0.2);
  update public.documento_fiscal set
    estado = v_estado, motivo_estado = left(p->>'motivo', 300),
    cufe = case when v_regen then null else coalesce(nullif(p->>'cufe', ''), cufe) end,
    proveedor_ref = case when v_regen then null else coalesce(nullif(p->>'proveedor_ref', ''), proveedor_ref) end,
    emision = case when v_regen then null else emision end, adquirente = case when v_regen then null else adquirente end,
    ref_manual = case when nullif(p->>'proveedor_ref', '') is not null or v_regen then false else ref_manual end,
    sin_documento = v_sin, regenerar = case when v_regen or (v_consulta and p->>'estado' not in ('PENDIENTE', 'INCIERTA')) then false else regenerar end,
    respuesta = coalesce(p->'respuesta', respuesta),
    validada_at = case when v_estado = 'VALIDADA' then now() else validada_at end,
    intentos = case when d.estado in ('EN_VALIDACION', 'INCIERTA') then d.intentos + 1 else d.intentos end,
    proximo_intento = now() + make_interval(secs => v_seg), lease_token = null, lease_hasta = null
  where id = d.id;
  if v_estado = 'VALIDADA' and d.tipo = 'FACTURA' then perform public.fiscal_generar_notas(d.pago_id); end if;
  return v_estado;
end $$;
revoke all on function public.fiscal_resultado(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fiscal_resultado(uuid, uuid, jsonb) to service_role;

-- Aviso (webhook del proveedor): no cambia estados, solo adelanta la consulta autenticada.
create or replace function public.fiscal_avisar(p_clave text)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if coalesce(length(p_clave), 0) < 8 then return 0; end if;
  update public.documento_fiscal set proximo_intento = now()
   where (cufe = p_clave or proveedor_ref = p_clave or id::text = p_clave) and estado in ('EN_VALIDACION', 'INCIERTA');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.fiscal_avisar(text) from public, anon, authenticated;
grant execute on function public.fiscal_avisar(text) to service_role;

create or replace function public.fiscal_pausar(p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.facturacion_control set pausada = true, pausa_motivo = left(p_motivo, 200), pausada_at = now(), updated_at = now() where id and not pausada
$$;
revoke all on function public.fiscal_pausar(text) from public, anon, authenticated;
grant execute on function public.fiscal_pausar(text) to service_role;

-- ── Archivos y correo ────────────────────────────────────────────────────
-- Rotación: lo que nunca llega no desplaza a lo nuevo; tras 40 intentos deja de pedirse.
create or replace function public.fiscal_pendientes_archivos(p_proveedor text, p_entorno text, p_limite int default 10)
returns setof public.documento_fiscal language sql security definer set search_path = public as $$
  with c as (
    select id from public.documento_fiscal
     where estado = 'VALIDADA' and proveedor = p_proveedor and entorno = p_entorno
       and (xml_ruta is null or pdf_ruta is null or adjunto_ruta is null) and archivos_intentos < 40
       and (archivos_intento_at is null or archivos_intento_at < now() - make_interval(mins => least(5 * archivos_intentos, 720)))
     order by archivos_intento_at nulls first, validada_at
     limit least(greatest(p_limite, 1), 50) for update skip locked)
  update public.documento_fiscal d set archivos_intentos = d.archivos_intentos + 1, archivos_intento_at = now()
    from c where d.id = c.id returning d.*
$$;
revoke all on function public.fiscal_pendientes_archivos(text, text, int) from public, anon, authenticated;
grant execute on function public.fiscal_pendientes_archivos(text, text, int) to service_role;

create or replace function public.fiscal_registrar_archivo(p_id uuid, p_clase text, p_ruta text, p_sha256 text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'HASH_INVALIDO'; end if;
  if p_clase = 'xml' then
    update public.documento_fiscal set xml_ruta = p_ruta, xml_sha256 = p_sha256, xml_at = now() where id = p_id and estado = 'VALIDADA' and (xml_sha256 is null or xml_sha256 = p_sha256);
  elsif p_clase = 'adjunto' then
    update public.documento_fiscal set adjunto_ruta = p_ruta, adjunto_sha256 = p_sha256, adjunto_at = now() where id = p_id and estado = 'VALIDADA' and (adjunto_sha256 is null or adjunto_sha256 = p_sha256);
  elsif p_clase = 'pdf' then
    update public.documento_fiscal set pdf_ruta = p_ruta, pdf_sha256 = p_sha256, pdf_at = now() where id = p_id and estado = 'VALIDADA';
  else
    raise exception 'CLASE_INVALIDA';
  end if;
  if not found then raise exception 'ARCHIVO_NO_REGISTRADO'; end if;
  insert into public.documento_fiscal_evento (documento_id, tipo, detalle) values (p_id, 'ARCHIVO', jsonb_build_object('clase', p_clase, 'sha256', p_sha256));
end $$;
revoke all on function public.fiscal_registrar_archivo(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.fiscal_registrar_archivo(uuid, text, text, text) to service_role;

create or replace function public.fiscal_correo_tomar(p_entorno text, p_limite int default 10)
returns setof public.documento_fiscal language plpgsql security definer set search_path = public as $$
begin
  update public.documento_fiscal set correo_estado = 'ERROR', correo_error = 'ENVIO_INTERRUMPIDO'
   where correo_estado = 'ENVIANDO' and correo_at < now() - interval '15 minutes';
  return query
    with c as (select d.id from public.documento_fiscal d
      where d.estado = 'VALIDADA' and d.entorno = p_entorno and (d.xml_ruta is not null or d.adjunto_ruta is not null) and d.pdf_ruta is not null
        and d.correo_estado in ('PENDIENTE', 'ERROR') and d.correo_intentos < 5
        and (d.correo_at is null or d.correo_at < now() - make_interval(mins => 5 * (d.correo_intentos + 1)) or d.correo_intentos = 0)
      order by d.correo_at nulls first, d.validada_at
      limit least(greatest(p_limite, 1), 50) for update skip locked)
    update public.documento_fiscal d set correo_estado = 'ENVIANDO', correo_at = now(), correo_intentos = d.correo_intentos + 1
      from c where d.id = c.id returning d.*;
end $$;
revoke all on function public.fiscal_correo_tomar(text, int) from public, anon, authenticated;
grant execute on function public.fiscal_correo_tomar(text, int) to service_role;

-- Canal vigente según la configuración del servidor. Con 'proveedor', lo validado queda POR_PROVEEDOR.
create or replace function public.fiscal_registrar_canal(p_canal text, p_entorno text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_canal not in ('ninguno', 'resend', 'proveedor') then raise exception 'CANAL_INVALIDO'; end if;
  update public.facturacion_control set canal_correo = p_canal where id and canal_correo <> p_canal;
  if p_canal = 'proveedor' then
    update public.documento_fiscal set correo_estado = 'POR_PROVEEDOR', correo_at = now()
     where estado = 'VALIDADA' and entorno = p_entorno and correo_estado = 'PENDIENTE'
       -- Solo lo que de verdad se transmitió pidiendo al proveedor que enviara el correo.
       and (payload_enviado->>'send_email' = '1' or payload_enviado #>> '{document,generalInformation,acquirerEmail}' is not null);
  end if;
end $$;
revoke all on function public.fiscal_registrar_canal(text, text) from public, anon, authenticated;
grant execute on function public.fiscal_registrar_canal(text, text) to service_role;

-- "ENVIADO" = el proveedor de correo aceptó la petición; "ENTREGADO" solo llega por su aviso firmado.
create or replace function public.fiscal_correo_resultado(p_id uuid, p_estado text, p_correo_id text, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_estado not in ('ENVIADO', 'ERROR', 'POR_PROVEEDOR') then raise exception 'ESTADO_INVALIDO'; end if;
  update public.documento_fiscal set correo_estado = p_estado, correo_id = coalesce(p_correo_id, correo_id), correo_error = left(p_error, 200), correo_at = now()
   where id = p_id and estado = 'VALIDADA';
  insert into public.documento_fiscal_evento (documento_id, tipo, detalle) values (p_id, 'CORREO', jsonb_strip_nulls(jsonb_build_object('estado', p_estado)));
end $$;
revoke all on function public.fiscal_correo_resultado(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.fiscal_correo_resultado(uuid, text, text, text) to service_role;

create or replace function public.fiscal_correo_evento(p_correo_id text, p_estado text)
returns int language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_estado not in ('ENTREGADO', 'REBOTADO') or coalesce(p_correo_id, '') = '' then return 0; end if;
  update public.documento_fiscal set correo_estado = p_estado, correo_at = now()
   where correo_id = p_correo_id and correo_estado in ('ENVIADO', 'ENVIANDO', case when p_estado = 'REBOTADO' then 'ENTREGADO' else 'ENVIADO' end)
  returning id into v_id;
  if v_id is null then return 0; end if;
  insert into public.documento_fiscal_evento (documento_id, tipo, detalle) values (v_id, 'CORREO', jsonb_build_object('estado', p_estado));
  return 1;
end $$;
revoke all on function public.fiscal_correo_evento(text, text) from public, anon, authenticated;
grant execute on function public.fiscal_correo_evento(text, text) to service_role;

-- Reenvío (dueño o SuperSU): nunca vuelve a emitir; limitado a uno cada 10 minutos.
create or replace function public.fiscal_reenviar_correo(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal;
begin
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found or auth.uid() is null or not (coalesce(public.is_barberia_de(d.negocio_id), false) or coalesce(public.is_supersu(), false)) then
    raise exception 'NO_AUTORIZADO';
  end if;
  if d.estado <> 'VALIDADA' then raise exception 'DOCUMENTO_NO_VALIDADO'; end if;
  if not exists (select 1 from public.facturacion_control where id and canal_correo = 'resend') then raise exception 'SIN_CANAL_DE_REENVIO'; end if;
  if d.correo_estado in ('PENDIENTE', 'ENVIANDO') then raise exception 'ENVIO_EN_CURSO'; end if;
  if d.correo_at > now() - interval '10 minutes' then raise exception 'ESPERA_ANTES_DE_REENVIAR'; end if;
  if (select count(*) from public.documento_fiscal_evento where documento_id = d.id and tipo = 'REENVIO_SOLICITADO' and created_at > now() - interval '24 hours') >= 5 then
    raise exception 'LIMITE_DE_REENVIOS';
  end if;
  update public.documento_fiscal set correo_estado = 'PENDIENTE', correo_intentos = 0, correo_error = null, correo_solicitud = correo_solicitud + 1
   where id = d.id;
  insert into public.documento_fiscal_evento (documento_id, tipo, actor_tipo, actor_id) values (d.id, 'REENVIO_SOLICITADO', 'USUARIO', auth.uid());
end $$;
revoke all on function public.fiscal_reenviar_correo(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_reenviar_correo(uuid) to authenticated;

-- ── Reembolsos → notas crédito ───────────────────────────────────────────
create or replace function public.fiscal_registrar_reembolso(p_pago_id uuid, p_origen text, p_referencia text, p_monto numeric,
  p_estado text, p_motivo text default null, p_actor uuid default null, p_id_transaccion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare p public.pago; v_id uuid; v_total numeric;
begin
  select * into p from public.pago where id = p_pago_id for update;
  if not found or not public._pago_es_ingreso_stylernow(p) then return null; end if;     -- nunca para dinero de barberías
  -- EN_DISPUTA: un contracargo o mediación que termina en devolución también corrige la factura.
  if p.estado not in ('APROBADO', 'REEMBOLSADO', 'REEMBOLSADO_PARCIAL', 'EN_DISPUTA') then return null; end if;
  -- Un reintegro de la pasarela solo afecta la factura si devuelve la transacción FACTURADA. Devolver un segundo cargo (doble cobro)
  -- nunca anula la factura legítima.
  if p_origen = 'MERCADOPAGO' and p_id_transaccion is distinct from p.id_transaccion_pasarela then return null; end if;
  -- Si una persona ya registró a mano la devolución de este cobro de pasarela, el aviso posterior no se suma solo: lo decide alguien.
  if p_origen = 'MERCADOPAGO' and p_estado = 'CONFIRMADO'
     and not exists (select 1 from public.reembolso_fiscal y where y.pago_id = p.id and y.origen = 'MERCADOPAGO' and y.referencia = p_referencia and y.estado = 'CONFIRMADO')
     and exists (select 1 from public.reembolso_fiscal x where x.pago_id = p.id and x.origen = 'ADMIN' and x.estado = 'CONFIRMADO') then
    perform public.pago_revision_abrir(p.id, 'REEMBOLSO_EXTERNO', p_referencia, jsonb_build_object('motivo', 'YA_HAY_REINTEGRO_MANUAL', 'monto', p_monto));
    return null;
  end if;
  insert into public.reembolso_fiscal as t (pago_id, negocio_id, origen, referencia, monto, estado, motivo, actor_id, confirmado_at)
  values (p.id, p.negocio_id, p_origen, p_referencia, p_monto, p_estado, left(p_motivo, 300), p_actor, case when p_estado = 'CONFIRMADO' then now() end)
  on conflict (pago_id, origen, referencia) do update
    set estado = case when t.estado = 'CONFIRMADO' then t.estado else excluded.estado end,
        confirmado_at = coalesce(t.confirmado_at, excluded.confirmado_at), updated_at = now()
  returning id into v_id;
  select coalesce(sum(monto), 0) into v_total from public.reembolso_fiscal where pago_id = p.id and estado = 'CONFIRMADO';
  if v_total > p.monto then
    perform public.pago_revision_abrir(p.id, 'REEMBOLSO_EXCEDE', p_referencia, jsonb_build_object('cobrado', p.monto, 'reembolsado', v_total));
    return v_id;
  end if;
  perform public.fiscal_generar_notas(p.id);
  return v_id;
end $$;
revoke all on function public.fiscal_registrar_reembolso(uuid, text, text, numeric, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.fiscal_registrar_reembolso(uuid, text, text, numeric, text, text, uuid, text) to service_role;

-- Red de seguridad de reintegros cuyo aviso se perdió: facturas cuyo cobro toca volver a consultar en la pasarela (rotativo).
create or replace function public.fiscal_reintegros_por_revisar(p_entorno text, p_limite int default 10)
returns table (cobro_id uuid, transaccion text) language sql security definer set search_path = public as $$
  with c as (
    select d.id from public.documento_fiscal d join public.pago p on p.id = d.pago_id
     where d.tipo = 'FACTURA' and d.entorno = p_entorno and p.pasarela in ('MERCADOPAGO', 'MERCADO_PAGO')
       and p.id_transaccion_pasarela is not null and d.created_at > now() - interval '180 days'
       and (d.reintegros_revisados_at is null or d.reintegros_revisados_at < now() - interval '20 hours')
     order by d.reintegros_revisados_at nulls first, d.created_at desc
     limit least(greatest(coalesce(p_limite, 10), 1), 100)
     for update of d skip locked)
  update public.documento_fiscal x set reintegros_revisados_at = now() from c where x.id = c.id
  returning x.pago_id, x.foto->>'id_transaccion'
$$;
revoke all on function public.fiscal_reintegros_por_revisar(text, int) from public, anon, authenticated;
grant execute on function public.fiscal_reintegros_por_revisar(text, int) to service_role;

-- ── Administración (SuperSU) ─────────────────────────────────────────────
create or replace function public._fiscal_exigir_supersu(p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 10 then raise exception 'MOTIVO_REQUERIDO'; end if;
end $$;
revoke all on function public._fiscal_exigir_supersu(text) from public, anon, authenticated;

create or replace function public._fiscal_auditar(p_accion text, p_id uuid, p_negocio uuid, p_detalle jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id, payload_despues)
  values ('facturacion', p_id, p_accion, 'SUPERSU', auth.uid(), p_negocio, p_detalle)
$$;
revoke all on function public._fiscal_auditar(text, uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public._fiscal_reactivar_config()
returns void language sql security definer set search_path = public as $$
  update public.documento_fiscal set estado = 'PENDIENTE', motivo_estado = null, proximo_intento = now() where estado = 'PENDIENTE_CONFIG'
$$;
revoke all on function public._fiscal_reactivar_config() from public, anon, authenticated;

create or replace function public.fiscal_admin_reintentar(p_id uuid, p_motivo text)
returns text language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal; v text; v_regenerar boolean;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if d.estado not in ('RECHAZADA', 'REVISION_MANUAL', 'ERROR_NO_RECUPERABLE', 'PENDIENTE_DATOS', 'PENDIENTE_CONFIG') then raise exception 'ESTADO_NO_REINTENTABLE'; end if;
  -- Se regenera (mismo número, versión anterior al historial) si la DIAN rechazó, si nunca se transmitió o si ya consta que no
  -- quedó documento. Si el proveedor dijo "datos inválidos", primero se confirma consultando y solo entonces se regenera.
  -- Resultado desconocido: solo consultar.
  v_regenerar := d.estado = 'RECHAZADA' or d.transmitido_at is null or (d.sin_documento and d.emision is null);
  v := case when v_regenerar then 'PENDIENTE' else 'INCIERTA' end;
  if v_regenerar and d.emision is not null then
    insert into public.documento_fiscal_evento (documento_id, tipo, detalle, actor_tipo, actor_id)
    values (d.id, 'EMISION_ANTERIOR', jsonb_build_object('emision', d.emision, 'payload', d.payload_enviado, 'cufe', d.cufe), 'USUARIO', auth.uid());
    update public.documento_fiscal set emision = null, adquirente = null, cufe = null, proveedor_ref = null where id = p_id;
  end if;
  update public.documento_fiscal set estado = v, motivo_estado = 'REINTENTO_ADMIN', intentos = 0, proximo_intento = now(), lease_token = null, lease_hasta = null,
         regenerar = not v_regenerar and d.sin_documento
   where id = p_id;
  perform public._fiscal_auditar('FISCAL_REINTENTO', p_id, d.negocio_id, jsonb_build_object('desde', d.estado, 'hacia', v, 'motivo', left(p_motivo, 300)));
  return v;
end $$;

-- Número atado a una resolución que ya no sirve: se anula (queda en el historial) y el documento tomará uno de la resolución activa.
-- Solo si consta que ese número no dejó documento en el proveedor.
create or replace function public.fiscal_admin_liberar_numero(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal; r public.resolucion_fiscal; v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if d.numero is null then raise exception 'DOCUMENTO_SIN_NUMERO'; end if;
  if d.estado not in ('RECHAZADA', 'REVISION_MANUAL', 'PENDIENTE_CONFIG') then raise exception 'ESTADO_NO_LIBERABLE'; end if;
  if not (d.transmitido_at is null or d.sin_documento) then raise exception 'DOCUMENTO_PUEDE_EXISTIR_EN_PROVEEDOR'; end if;
  select * into r from public.resolucion_fiscal where id = d.resolucion_id;
  if r.activa and v_hoy between r.vigente_desde and r.vigente_hasta then raise exception 'RESOLUCION_AUN_VIGENTE'; end if;
  insert into public.documento_fiscal_evento (documento_id, tipo, detalle, actor_tipo, actor_id)
  values (d.id, 'NUMERO_LIBERADO', jsonb_build_object('resolucion', d.resolucion_numero, 'prefijo', d.prefijo, 'numero', d.numero,
          'cufe', d.cufe, 'emision', d.emision, 'payload', d.payload_enviado, 'motivo', left(p_motivo, 300)), 'USUARIO', auth.uid());
  perform set_config('stylernow.liberar_numero', d.id::text, true);
  update public.documento_fiscal set numero = null, prefijo = null, resolucion_id = null, resolucion_numero = null, emision = null, adquirente = null,
         payload_enviado = null, cufe = null, proveedor_ref = null, transmitido_at = null, sin_documento = false, regenerar = false,
         estado = 'PENDIENTE', motivo_estado = 'NUMERO_LIBERADO', intentos = 0, proximo_intento = now(), lease_token = null, lease_hasta = null
   where id = d.id;
  perform set_config('stylernow.liberar_numero', '', true);
  perform public._fiscal_auditar('FISCAL_NUMERO_LIBERADO', d.id, d.negocio_id, jsonb_build_object('prefijo', d.prefijo, 'numero', d.numero, 'motivo', left(p_motivo, 300)));
end $$;

-- Una persona comprobó en el portal del proveedor que ese documento es el nuestro: se anota su identificador y se consulta.
-- No valida nada por sí misma: el estado lo sigue dictando la consulta autenticada.
create or replace function public.fiscal_admin_vincular_documento(p_id uuid, p_ref text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal; v_ref text := btrim(coalesce(p_ref, ''));
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if length(v_ref) not between 4 and 200 then raise exception 'IDENTIFICADOR_INVALIDO'; end if;
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if d.estado <> 'REVISION_MANUAL' or d.transmitido_at is null or d.emision is null then raise exception 'ESTADO_NO_VINCULABLE'; end if;
  if d.cufe is not null or (d.proveedor_ref is not null and not d.ref_manual) then raise exception 'YA_TIENE_IDENTIFICADOR_DEL_PROVEEDOR'; end if;
  if exists (select 1 from public.documento_fiscal x where x.id <> d.id and x.proveedor = d.proveedor and x.proveedor_ref = v_ref) then
    raise exception 'IDENTIFICADOR_YA_USADO';
  end if;
  update public.documento_fiscal set proveedor_ref = v_ref, ref_manual = true, estado = 'INCIERTA', motivo_estado = 'VINCULADO_ADMIN', intentos = 0,
         regenerar = false, sin_documento = false, proximo_intento = now(), lease_token = null, lease_hasta = null
   where id = d.id;
  perform public._fiscal_auditar('FISCAL_DOCUMENTO_VINCULADO', d.id, d.negocio_id, jsonb_build_object('referencia', v_ref, 'anterior', d.proveedor_ref, 'motivo', left(p_motivo, 300)));
end $$;

-- La otra salida de la revisión por identidad: una persona comprobó que el documento con ese número es de OTRO. Queda en el historial,
-- el número se abandona y la factura toma el siguiente de la resolución activa.
create or replace function public.fiscal_admin_descartar_consecutivo(p_id uuid, p_ref_ajeno text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.documento_fiscal; v_ref text := btrim(coalesce(p_ref_ajeno, ''));
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if length(v_ref) not between 4 and 200 then raise exception 'IDENTIFICADOR_INVALIDO'; end if;
  select * into d from public.documento_fiscal where id = p_id for update;
  if not found then raise exception 'DOCUMENTO_NO_ENCONTRADO'; end if;
  if d.estado <> 'REVISION_MANUAL' or d.numero is null or d.motivo_estado is distinct from 'YABI_CONSECUTIVO_SIN_IDENTIDAD_VERIFICADA' then
    raise exception 'ESTADO_NO_DESCARTABLE';
  end if;
  if v_ref is not distinct from d.proveedor_ref or v_ref is not distinct from d.cufe then raise exception 'ES_EL_DOCUMENTO_PROPIO'; end if;
  -- Si el proveedor ya nos devolvió un identificador o CUFE de este envío, hay rastro de un documento propio: no se abandona.
  if d.cufe is not null or (d.proveedor_ref is not null and not d.ref_manual) then raise exception 'YA_TIENE_IDENTIFICADOR_DEL_PROVEEDOR'; end if;
  insert into public.documento_fiscal_evento (documento_id, tipo, detalle, actor_tipo, actor_id)
  values (d.id, 'CONSECUTIVO_AJENO', jsonb_build_object('identificador_ajeno', v_ref, 'identificador_anterior', d.proveedor_ref, 'anterior_manual', d.ref_manual, 'resolucion', d.resolucion_numero, 'prefijo', d.prefijo,
          'numero', d.numero, 'emision', d.emision, 'payload', d.payload_enviado, 'motivo', left(p_motivo, 300)), 'USUARIO', auth.uid());
  update public.documento_fiscal set sin_documento = true where id = d.id;
  perform set_config('stylernow.liberar_numero', d.id::text, true);
  update public.documento_fiscal set numero = null, prefijo = null, resolucion_id = null, resolucion_numero = null, emision = null, adquirente = null,
         payload_enviado = null, cufe = null, proveedor_ref = null, ref_manual = false, transmitido_at = null, sin_documento = false, regenerar = false,
         estado = 'PENDIENTE', motivo_estado = 'CONSECUTIVO_AJENO', intentos = 0, proximo_intento = now(), lease_token = null, lease_hasta = null
   where id = d.id;
  perform set_config('stylernow.liberar_numero', '', true);
  perform public._fiscal_auditar('FISCAL_CONSECUTIVO_AJENO', d.id, d.negocio_id, jsonb_build_object('prefijo', d.prefijo, 'numero', d.numero, 'identificador_ajeno', v_ref));
end $$;

create or replace function public.fiscal_admin_reanudar(p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  update public.facturacion_control set pausada = false, pausa_motivo = null, pausada_at = null, updated_at = now(), updated_by = auth.uid() where id;
  perform public._fiscal_auditar('FISCAL_COLA_REANUDADA', null, null, jsonb_build_object('motivo', left(p_motivo, 300)));
end $$;

create or replace function public.fiscal_admin_control(p_exigir_perfil boolean, p_pausar boolean, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  update public.facturacion_control set exigir_perfil_antes_de_pagar = coalesce(p_exigir_perfil, exigir_perfil_antes_de_pagar),
    pausada = coalesce(p_pausar, pausada), pausa_motivo = case when p_pausar then left(p_motivo, 200) when p_pausar = false then null else pausa_motivo end,
    pausada_at = case when p_pausar then now() when p_pausar = false then null else pausada_at end, updated_at = now(), updated_by = auth.uid() where id;
  perform public._fiscal_auditar('FISCAL_CONTROL', null, null, jsonb_build_object('exigir_perfil', p_exigir_perfil, 'pausar', p_pausar, 'motivo', left(p_motivo, 300)));
end $$;

create or replace function public.fiscal_admin_concepto(p_codigo text, p jsonb, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.concepto_facturable;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  update public.concepto_facturable set
    descripcion = coalesce(nullif(p->>'descripcion', ''), descripcion),
    tratamiento_iva = nullif(p->>'tratamiento_iva', ''), tarifa_iva = nullif(p->>'tarifa_iva', '')::numeric,
    precio_incluye_iva = (p->>'precio_incluye_iva')::boolean, momento_emision = nullif(p->>'momento_emision', ''),
    aprobado = coalesce((p->>'aprobado')::boolean, false), aprobado_por = nullif(btrim(coalesce(p->>'aprobado_por', '')), ''),
    evidencia = nullif(btrim(coalesce(p->>'evidencia', '')), ''), vigente_desde = nullif(p->>'vigente_desde', '')::date,
    version = version + 1, updated_at = now()
  where codigo = p_codigo returning * into c;
  if not found then raise exception 'CONCEPTO_NO_ENCONTRADO'; end if;
  insert into public.concepto_facturable_historial (codigo, version, datos, actor_id) values (c.codigo, c.version, to_jsonb(c), auth.uid());
  perform public._fiscal_auditar('FISCAL_CONCEPTO', null, null, jsonb_build_object('codigo', p_codigo, 'version', c.version, 'motivo', left(p_motivo, 300)));
  if c.aprobado then perform public._fiscal_reactivar_config(); end if;
end $$;

create or replace function public.fiscal_admin_medio_pago(p_tipo text, p_codigo_dian text, p_aprobado_por text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  update public.medio_pago_fiscal set codigo_dian = nullif(p_codigo_dian, ''), aprobado_por = nullif(btrim(coalesce(p_aprobado_por, '')), ''),
    aprobado = nullif(p_codigo_dian, '') is not null and nullif(btrim(coalesce(p_aprobado_por, '')), '') is not null, updated_at = now()
  where tipo_pasarela = p_tipo;
  if not found then raise exception 'MEDIO_NO_ENCONTRADO'; end if;
  perform public._fiscal_auditar('FISCAL_MEDIO_PAGO', null, null, jsonb_build_object('tipo', p_tipo, 'codigo', p_codigo_dian, 'motivo', left(p_motivo, 300)));
  perform public._fiscal_reactivar_config();
end $$;

create or replace function public.fiscal_admin_emisor(p jsonb, p_motivo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_nit text := regexp_replace(coalesce(p->>'nit', ''), '[^0-9]', '', 'g');
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if public.fiscal_nit_dv(v_nit) is null or public.fiscal_nit_dv(v_nit) <> coalesce(p->>'dv', '') then raise exception 'DIGITO_VERIFICACION_INVALIDO'; end if;
  select id into v_id from public.emisor_fiscal where activo;
  if v_id is null then
    insert into public.emisor_fiscal (nit, dv, razon_social, rut_verificado, rut_verificado_por)
    values (v_nit, p->>'dv', btrim(p->>'razon_social'), coalesce((p->>'rut_verificado')::boolean, false), nullif(p->>'rut_verificado_por', ''))
    returning id into v_id;
  else
    update public.emisor_fiscal set nit = v_nit, dv = p->>'dv', razon_social = btrim(p->>'razon_social'),
      rut_verificado = coalesce((p->>'rut_verificado')::boolean, false), rut_verificado_por = nullif(p->>'rut_verificado_por', ''), updated_at = now()
    where id = v_id;
  end if;
  perform public._fiscal_auditar('FISCAL_EMISOR', v_id, null, jsonb_build_object('motivo', left(p_motivo, 300)));
  perform public._fiscal_reactivar_config();
  return v_id;
end $$;

create or replace function public.fiscal_admin_resolucion(p jsonb, p_motivo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_emisor uuid;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  select id into v_emisor from public.emisor_fiscal where activo;
  if v_emisor is null then raise exception 'EMISOR_NO_CONFIGURADO'; end if;
  if exists (select 1 from public.documento_fiscal x where x.emisor_id = v_emisor and x.entorno = p->>'entorno' and x.tipo = p->>'tipo'
               and x.prefijo = upper(coalesce(p->>'prefijo', '')) and x.numero between coalesce((p->>'siguiente')::bigint, (p->>'desde')::bigint) and (p->>'hasta')::bigint) then
    raise exception 'NUMERACION_YA_USADA';
  end if;
  update public.resolucion_fiscal set activa = false, updated_at = now()
   where emisor_id = v_emisor and entorno = p->>'entorno' and tipo = p->>'tipo' and activa;
  -- Misma resolución y prefijo: se corrige si aún no tiene documentos; si ya los tiene, es inmutable.
  select id into v_id from public.resolucion_fiscal
   where emisor_id = v_emisor and entorno = p->>'entorno' and tipo = p->>'tipo' and numero_resolucion = btrim(p->>'numero_resolucion')
     and prefijo = upper(coalesce(p->>'prefijo', ''));
  if v_id is not null then
    if exists (select 1 from public.documento_fiscal x where x.resolucion_id = v_id) then raise exception 'RESOLUCION_CON_DOCUMENTOS'; end if;
    update public.resolucion_fiscal set desde = (p->>'desde')::bigint, hasta = (p->>'hasta')::bigint,
           siguiente = coalesce((p->>'siguiente')::bigint, (p->>'desde')::bigint), vigente_desde = (p->>'vigente_desde')::date,
           vigente_hasta = (p->>'vigente_hasta')::date, activa = true, updated_at = now()
     where id = v_id;
  else
    insert into public.resolucion_fiscal (emisor_id, entorno, tipo, numero_resolucion, prefijo, desde, hasta, siguiente, vigente_desde, vigente_hasta)
    values (v_emisor, p->>'entorno', p->>'tipo', btrim(p->>'numero_resolucion'), upper(coalesce(p->>'prefijo', '')), (p->>'desde')::bigint,
            (p->>'hasta')::bigint, coalesce((p->>'siguiente')::bigint, (p->>'desde')::bigint), (p->>'vigente_desde')::date, (p->>'vigente_hasta')::date)
    returning id into v_id;
  end if;
  perform public._fiscal_auditar('FISCAL_RESOLUCION', v_id, null, jsonb_build_object('motivo', left(p_motivo, 300)));
  perform public._fiscal_reactivar_config();
  return v_id;
end $$;

create or replace function public.fiscal_admin_confirmar_reembolso(p_pago_id uuid, p_monto numeric, p_referencia text, p_motivo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if length(btrim(coalesce(p_referencia, ''))) < 4 or coalesce(p_monto, 0) <= 0 then raise exception 'REFERENCIA_O_MONTO_INVALIDO'; end if;
  -- El cobro se bloquea antes de comprobar: dos registros simultáneos se atienden uno tras otro.
  perform 1 from public.pago where id = p_pago_id for update;
  -- Los reintegros hechos por Mercado Pago llegan solos desde la pasarela; registrarlos aquí también duplicaría la nota.
  -- Una referencia repetida no puede responder como un registro nuevo.
  if exists (select 1 from public.reembolso_fiscal x where x.pago_id = p_pago_id and x.origen = 'ADMIN' and x.referencia = btrim(p_referencia)) then
    raise exception 'REFERENCIA_YA_REGISTRADA';
  end if;
  -- Excepción para cobros de pasarela: caso resuelto como NOTA_CREDITO sobre LA TRANSACCIÓN FACTURADA (nunca la de un segundo cargo),
  -- y un solo registro manual. Un contracargo no llega como reintegro, así que admite el saldo aunque haya reintegros de la pasarela;
  -- una devolución externa solo si la pasarela no informó ninguno. El tope es siempre lo cobrado.
  if (select pasarela from public.pago where id = p_pago_id) is distinct from 'TRANSFERENCIA' then
    if not exists (select 1 from public.pago_revision v join public.pago g on g.id = v.pago_id
        where v.pago_id = p_pago_id and v.estado = 'RESUELTO' and v.decision = 'NOTA_CREDITO' and v.id_transaccion = g.id_transaccion_pasarela
          and (v.tipo = 'CONTRACARGO' or (v.tipo = 'REEMBOLSO_EXTERNO' and not exists (select 1 from public.reembolso_fiscal x
                 where x.pago_id = p_pago_id and x.origen = 'MERCADOPAGO' and x.estado = 'CONFIRMADO')))) then
      raise exception 'SOLO_PARA_COBROS_POR_TRANSFERENCIA';
    end if;
    if exists (select 1 from public.reembolso_fiscal x where x.pago_id = p_pago_id and x.origen = 'ADMIN') then
      raise exception 'YA_HAY_REINTEGRO_MANUAL';
    end if;
  end if;
  if p_monto + coalesce((select sum(monto) from public.reembolso_fiscal where pago_id = p_pago_id and estado = 'CONFIRMADO'), 0)
     > (select monto from public.pago where id = p_pago_id) then raise exception 'REEMBOLSO_EXCEDE_EL_COBRO'; end if;
  v_id := public.fiscal_registrar_reembolso(p_pago_id, 'ADMIN', btrim(p_referencia), p_monto, 'CONFIRMADO', p_motivo, auth.uid());
  if v_id is null then raise exception 'PAGO_NO_ELEGIBLE'; end if;
  perform public._fiscal_auditar('FISCAL_REEMBOLSO_CONFIRMADO', v_id, null, jsonb_build_object('pago_id', p_pago_id, 'monto', p_monto));
  return v_id;
end $$;

-- Transferencia recibida por StylerNow, ya verificada por una persona: queda como cobro auditable (no activa servicios por sí misma).
create or replace function public.fiscal_admin_registrar_transferencia(p_negocio_id uuid, p_concepto text, p_monto numeric,
  p_referencia text, p_entorno text, p_motivo text, p_plan text default null, p_ciclo text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ref text := upper(btrim(coalesce(p_referencia, '')));
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if p_concepto not in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA') then raise exception 'CONCEPTO_INVALIDO'; end if;
  if coalesce(p_monto, 0) <= 0 or length(v_ref) < 6 or p_entorno not in ('SANDBOX', 'PRODUCCION') then raise exception 'DATOS_INVALIDOS'; end if;
  if not exists (select 1 from public.negocio where id = p_negocio_id) then raise exception 'NEGOCIO_NO_ENCONTRADO'; end if;
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, id_transaccion_pasarela, entorno, procesado_at, metadata)
  values (p_negocio_id, 'SUSCRIPCION', p_monto, 'APROBADO', 'TRANSFERENCIA', 'TRF-' || v_ref, p_entorno, now(),
          jsonb_strip_nulls(jsonb_build_object('concepto', p_concepto, 'plan_codigo_nuevo', p_plan, 'ciclo', p_ciclo,
                                               'verificado_por', auth.uid(), 'evidencia', left(p_motivo, 300))))
  returning id into v_id;
  perform public._fiscal_auditar('FISCAL_TRANSFERENCIA_REGISTRADA', v_id, p_negocio_id, jsonb_build_object('concepto', p_concepto, 'monto', p_monto, 'referencia', v_ref));
  return v_id;
end $$;

do $$
declare f text;
begin
  foreach f in array array['fiscal_admin_reintentar(uuid,text)', 'fiscal_admin_reanudar(text)', 'fiscal_admin_control(boolean,boolean,text)',
    'fiscal_admin_concepto(text,jsonb,text)', 'fiscal_admin_medio_pago(text,text,text,text)', 'fiscal_admin_emisor(jsonb,text)',
    'fiscal_admin_resolucion(jsonb,text)', 'fiscal_admin_confirmar_reembolso(uuid,numeric,text,text)',
    'fiscal_admin_registrar_transferencia(uuid,text,numeric,text,text,text,text,text)', 'fiscal_admin_liberar_numero(uuid,text)', 'fiscal_admin_vincular_documento(uuid,text,text)', 'fiscal_admin_descartar_consecutivo(uuid,text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- ── Alertas ──────────────────────────────────────────────────────────────
create or replace function public.fiscal_alertas(p_entorno text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'pausada', c.pausada, 'pausa_motivo', c.pausa_motivo,
    'atrasados', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado <> 'VALIDADA'
                   and d.created_at < now() - make_interval(hours => c.umbral_pendiente_horas)),
    'rechazados', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado = 'RECHAZADA'),
    'inciertos', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado = 'INCIERTA'),
    'revision', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado in ('REVISION_MANUAL', 'ERROR_NO_RECUPERABLE')),
    'sin_datos', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado = 'PENDIENTE_DATOS'),
    'sin_config', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.estado = 'PENDIENTE_CONFIG'),
    'correo_fallido', (select count(*) from public.documento_fiscal d where d.entorno = p_entorno and d.correo_estado in ('ERROR', 'REBOTADO')),
    'numeracion_baja', (select count(*) from public.resolucion_fiscal r where r.activa and r.entorno = p_entorno and (r.hasta - r.siguiente + 1) < greatest((r.hasta - r.desde + 1) / 10, 20)),
    'resolucion_por_vencer', (select count(*) from public.resolucion_fiscal r where r.activa and r.entorno = p_entorno and r.vigente_hasta < current_date + 30),
    'cobros_en_revision', (select count(*) from public.pago_revision v where v.estado = 'ABIERTO'),
    'sin_clasificar', (select count(*) from public.evento_auditoria a where a.accion = 'FISCAL_NO_CLASIFICADO' and a.created_at > now() - interval '30 days'))
  from public.facturacion_control c where c.id
$$;
revoke all on function public.fiscal_alertas(text) from public, anon, authenticated;
grant execute on function public.fiscal_alertas(text) to service_role;

-- La misma situación se avisa una vez al día, no en cada pasada del worker. Un cambio de asuntos avisa enseguida y la huella
-- vacía (nada pendiente) la olvida. La actualización es atómica: dos pasadas simultáneas no avisan dos veces.
alter table public.facturacion_control add column if not exists alerta_huella text;
alter table public.facturacion_control add column if not exists alerta_at timestamptz;

create or replace function public.fiscal_alerta_reservar(p_huella text, p_horas int default 24)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_huella, '') = '' then
    update public.facturacion_control set alerta_huella = null, alerta_at = null where id and alerta_huella is not null;
    return false;
  end if;
  update public.facturacion_control set alerta_huella = left(p_huella, 300), alerta_at = now()
   where id and (alerta_huella is distinct from left(p_huella, 300) or alerta_at is null
                 or alerta_at < now() - make_interval(hours => least(greatest(coalesce(p_horas, 24), 1), 168)));
  return found;
end $$;
revoke all on function public.fiscal_alerta_reservar(text, int) from public, anon, authenticated;
grant execute on function public.fiscal_alerta_reservar(text, int) to service_role;

-- ── Disparo periódico base → aplicación (mismo patrón que la 198) ────────
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'fiscal_despacho') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'fiscal_despacho', 'Autoriza a la base a despertar el worker fiscal.');
  end if;
end $$;

create or replace function public.fiscal_despacho_secreto()
returns text language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'fiscal_despacho' limit 1
$$;
revoke all on function public.fiscal_despacho_secreto() from public, anon, authenticated;
grant execute on function public.fiscal_despacho_secreto() to service_role;

create or replace function public.fiscal_despertar_worker()
returns void language plpgsql security definer set search_path = public, vault, net as $$
declare v_secreto text; v_url text;
begin
  if not exists (select 1 from public.documento_fiscal where (estado in ('PENDIENTE', 'EN_VALIDACION', 'INCIERTA', 'EMITIENDO') and proximo_intento <= now())
                   or (estado = 'VALIDADA' and (((xml_ruta is null or pdf_ruta is null) and archivos_intentos < 40)
                       or (correo_estado in ('PENDIENTE', 'ERROR') and correo_intentos < 5
                           and exists (select 1 from public.facturacion_control c where c.id and c.canal_correo = 'resend'))))) then return; end if;
  select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'fiscal_despacho' limit 1;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notif_despacho_url' limit 1;
  if v_secreto is null or v_url is null then return; end if;
  perform net.http_post(url := rtrim(v_url, '/') || '/api/facturacion/procesar',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secreto),
    body := '{}'::jsonb, timeout_milliseconds := 8000);
end $$;
revoke all on function public.fiscal_despertar_worker() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'fiscal_worker') then perform cron.unschedule('fiscal_worker'); end if;
  perform cron.schedule('fiscal_worker', '*/5 * * * *', $job$select public.fiscal_despertar_worker()$job$);
end $$;

commit;
