-- StylerNow — Migración 252: elimina todo rastro de Mercado Pago en la base (decisión del propietario, 2026-12-18).
--
-- Cobros del cliente a la barbería: solo Wompi. Barbería → TAWILSTACK: solo Bold. Esta migración:
--   1. Borra el último pago de Mercado Pago (SANDBOX, RECHAZADO, plan 48.930) y sus movimientos de libro (más un movimiento huérfano de otro pago ya borrado).
--   2. Colombia pasa a Bold (los demás países no se tocan) y se actualizan restricciones; quita la rama de Mercado Pago de funciones fiscales, de libro y de reportes.
--   3. Cambia el proveedor de los cobros de adicionales/planes a Bold; retira solicitar_pago_plan/solicitar_upgrade_plan (flujo viejo; el plan va por bold_solicitar_pago_plan).
--   4. Renombra el trigger de pasarelas (ya no lleva el nombre de Mercado Pago) y borra las tablas de conexión del esquema de respaldo.
-- NO se tocan, por ser prueba legal/auditoría y no datos de funcionamiento: evento_auditoria, evidencia_legal y las versiones anteriores de texto_legal
-- (lo que cada persona aceptó en su momento). El esquema respaldo_20261122 (copia general de noviembre) se conserva salvo las tablas de Mercado Pago.

begin;
set local lock_timeout = '10s';

-- ═══ 1. Datos ═══
delete from public.libro_movimiento where proveedor = 'MERCADOPAGO';
delete from public.pago where id = 'e868b9f7-fa08-47b8-83ad-dc46edff236c' and pasarela = 'MERCADOPAGO';
do $$ begin
  if exists (select 1 from public.pago where upper(replace(coalesce(pasarela, ''), '_', '')) = 'MERCADOPAGO') then
    raise exception 'QUEDAN_PAGOS_DE_MERCADO_PAGO: revisar antes de continuar';
  end if;
end $$;

-- ═══ 2. Países y restricciones ═══
-- Solo Colombia se opera por ahora: los demás países NO se tocan (quedan fuera hasta investigar su regulación). Por eso la restricción
-- sigue aceptando el valor que ya tiene la fila de México; solo se agregan BOLD y WOMPI para Colombia.
alter table public.pais drop constraint if exists pais_pasarela_check;
update public.pais set pasarela = 'BOLD' where codigo = 'CO' and pasarela = 'MERCADOPAGO';
alter table public.pais add constraint pais_pasarela_check check (pasarela = any (array['BOLD','WOMPI','MERCADOPAGO','STRIPE','PAYONEER','MANUAL']::text[]));
alter table public.pago_reserva drop constraint if exists pago_reserva_metodo_check;
alter table public.pago_reserva add constraint pago_reserva_metodo_check check (metodo = any (array['TRANSFERENCIA_DIRECTA','WOMPI']::text[]));
alter table public.reembolso_fiscal drop constraint if exists reembolso_fiscal_origen_check;
alter table public.reembolso_fiscal add constraint reembolso_fiscal_origen_check check (origen = 'ADMIN');

-- ═══ 3. Funciones ═══
-- 3a. Trigger de pasarelas sin el nombre ni la rama de Mercado Pago.
create or replace function public.trg_validar_pasarela_pago()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'pago' and upper(coalesce(new.pasarela, '')) = 'WOMPI'
     and public.beneficiario_pago(new.tipo) is distinct from 'NEGOCIO' then
    -- El dinero de TAWILSTACK se cobra únicamente con Bold: nunca por la cuenta de Wompi de nadie.
    raise exception 'WOMPI_SOLO_COBROS_DE_BARBERIA';
  end if;
  return new;
end $$;
drop trigger if exists trg_bloquear_mercadopago on public.pago;
create trigger trg_validar_pasarela_pago before insert on public.pago for each row execute function public.trg_validar_pasarela_pago();
drop function if exists public.trg_bloquear_mercadopago();

-- 3b. Libro y reportes.
create or replace function public._libro_proveedor(p_pasarela text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_pasarela in ('EFECTIVO', 'DATAFONO_PROPIO') then 'LOCAL'
    else nullif(upper(btrim(coalesce(p_pasarela, ''))), '') end;
$$;

create or replace function public._pago_proveedor(p public.pago)
returns text language sql immutable set search_path = public as $$
  select nullif(upper(coalesce(p.pasarela, '')), '')
$$;

create or replace function public._fiscal_concepto(p public.pago)
returns text language sql immutable set search_path = public as $$
  select case
    when not public._pago_es_ingreso_stylernow(p) then null
    when coalesce(p.pasarela, '') not in ('TRANSFERENCIA', 'BOLD') then null
    when p.tipo::text = 'PAQUETE_CREDITOS_IA' then 'CREDITOS_IA'
    when p.tipo::text = 'PAQUETE_CONVERSACIONES_WHATSAPP' then 'WHATSAPP_PAQUETE'
    when p.metadata->>'concepto' in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA', 'FE_ADICIONAL') then p.metadata->>'concepto'
    when p.tipo::text = 'SUSCRIPCION' and p.metadata->>'concepto' is null and p.metadata->>'plan_codigo_nuevo' is not null then 'UPGRADE'
    else null end
$$;

-- 3c. Reembolsos fiscales: ya no hay reintegros automáticos de pasarela; solo el registro manual del SuperAdmin.
create or replace function public.fiscal_registrar_reembolso(p_pago_id uuid, p_origen text, p_referencia text, p_monto numeric, p_estado text, p_motivo text default null, p_actor uuid default null, p_id_transaccion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare p public.pago; v_id uuid; v_total numeric;
begin
  select * into p from public.pago where id = p_pago_id for update;
  if not found or not public._pago_es_ingreso_stylernow(p) then return null; end if;     -- nunca para dinero de barberías
  if p.estado not in ('APROBADO', 'REEMBOLSADO', 'REEMBOLSADO_PARCIAL', 'EN_DISPUTA') then return null; end if;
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

create or replace function public.fiscal_admin_confirmar_reembolso(p_pago_id uuid, p_monto numeric, p_referencia text, p_motivo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._fiscal_exigir_supersu(p_motivo);
  if length(btrim(coalesce(p_referencia, ''))) < 4 or coalesce(p_monto, 0) <= 0 then raise exception 'REFERENCIA_O_MONTO_INVALIDO'; end if;
  -- El cobro se bloquea antes de comprobar: dos registros simultáneos se atienden uno tras otro.
  perform 1 from public.pago where id = p_pago_id for update;
  -- Una referencia repetida no puede responder como un registro nuevo.
  if exists (select 1 from public.reembolso_fiscal x where x.pago_id = p_pago_id and x.origen = 'ADMIN' and x.referencia = btrim(p_referencia)) then
    raise exception 'REFERENCIA_YA_REGISTRADA';
  end if;
  -- Excepción para cobros de pasarela: caso resuelto como NOTA_CREDITO sobre LA TRANSACCIÓN FACTURADA (nunca la de un segundo cargo),
  -- y un solo registro manual.
  if (select pasarela from public.pago where id = p_pago_id) is distinct from 'TRANSFERENCIA' then
    if not exists (select 1 from public.pago_revision v join public.pago g on g.id = v.pago_id
        where v.pago_id = p_pago_id and v.estado = 'RESUELTO' and v.decision = 'NOTA_CREDITO' and v.id_transaccion = g.id_transaccion_pasarela
          and v.tipo in ('CONTRACARGO', 'REEMBOLSO_EXTERNO')) then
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

drop function if exists public.fiscal_reintegros_por_revisar(text, integer);

-- 3d. Listado de pagos de plataforma (solo Bold) y cobros de adicionales/planes: proveedor Bold.
do $$
declare f text; d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'pagos_plataforma_admin_listar';
  d := replace(d, $q$p_proveedor not in ('BOLD', 'MERCADOPAGO')$q$, $q$p_proveedor not in ('BOLD')$q$);
  d := replace(d, $q$case when upper(coalesce(p.pasarela, '')) = 'BOLD' then 'BOLD' else 'MERCADOPAGO' end$q$, $q$upper(coalesce(p.pasarela, ''))$q$);
  if d ~* 'mercado' then raise exception 'pagos_plataforma_admin_listar aún menciona Mercado Pago'; end if;
  execute d;
  for f in select unnest(array['adicional_iniciar','adicional_renovar','ads_iniciar_recarga','mi_marca_iniciar_pago','sede_extra_iniciar_pago','whatsapp_iniciar_pago_recarga']) loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    d := replace(d, $q$'MERCADOPAGO'$q$, $q$'BOLD'$q$);
    if d ~* 'mercado' then raise exception '% aún menciona Mercado Pago', f; end if;
    execute d;
  end loop;
end $$;

drop function if exists public.solicitar_pago_plan(uuid, plan_codigo, text);
drop function if exists public.solicitar_upgrade_plan(uuid, plan_codigo);

-- ═══ 4. Respaldo de noviembre: fuera las tablas de conexión de Mercado Pago ═══
drop table if exists respaldo_20261122.conexion_pago_evento;
drop table if exists respaldo_20261122.conexion_pago_negocio;
drop table if exists respaldo_20261122.oauth_estado;

-- ═══ Verificación: nada vivo en public menciona Mercado Pago ═══
do $$
declare n int;
begin
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~* 'mercado';
  if n > 0 then raise exception 'Quedan % funciones con Mercado Pago', n; end if;
  select count(*) into n from pg_constraint where connamespace = 'public'::regnamespace and pg_get_constraintdef(oid) ~* 'mercado' and conname <> 'pais_pasarela_check';
  if n > 0 then raise exception 'Quedan % restricciones con Mercado Pago', n; end if;
  select count(*) into n from public.pago where pasarela ~* 'mercado';
  if n > 0 then raise exception 'Quedan pagos con Mercado Pago'; end if;
end $$;

commit;
