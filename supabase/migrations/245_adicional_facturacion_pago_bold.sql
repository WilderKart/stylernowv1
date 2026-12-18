-- 245 · Cobro del adicional de facturación electrónica ($109.900/mes) con Bold, verificado en servidor, sin duplicados.
--
-- Todo lo que una barbería le paga a TAWILSTACK va por Bold (suscripciones, adicionales, este servicio). Reglas:
--   · El monto sale de `addon_precio` (nunca del navegador) y el cobro queda como `pago` BOLD con concepto FE_ADICIONAL.
--   · El adicional solo se activa cuando Bold confirma el pago (consulta server-to-server, monto, moneda y ambiente verificados:
--     mismo camino de `confirmarCobroBold` que el plan). Una referencia de pago nunca se acredita dos veces (`fe_adicional_pago`).
--   · Un pago FE_ADICIONAL en curso no bloquea el pago del plan, ni al revés.
--   · El concepto queda registrado como facturable de TAWILSTACK a la barbería (cola fiscal existente, hoy inactiva).
-- Aditiva. Sin cambios de RLS.

-- 1. Catálogo de conceptos facturables de TAWILSTACK: se agrega el adicional.
alter table public.concepto_facturable drop constraint if exists concepto_facturable_codigo_check;
alter table public.concepto_facturable add constraint concepto_facturable_codigo_check
  check (codigo in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA', 'WHATSAPP_PAQUETE', 'CREDITOS_IA', 'FE_ADICIONAL'));
insert into public.concepto_facturable (codigo, descripcion, codigo_producto)
values ('FE_ADICIONAL', 'Servicio adicional de facturación electrónica de StylerNow', 'SN-FE')
on conflict (codigo) do nothing;

-- 2. Clasificación fiscal: se reconocen los cobros por Bold y el nuevo concepto (la cola sigue apagada hasta aprobación contable).
create or replace function public._fiscal_concepto(p public.pago)
returns text language sql immutable set search_path = public as $$
  select case
    when not public._pago_es_ingreso_stylernow(p) then null
    when coalesce(p.pasarela, '') not in ('MERCADOPAGO', 'MERCADO_PAGO', 'TRANSFERENCIA', 'BOLD') then null
    when p.tipo::text = 'PAQUETE_CREDITOS_IA' then 'CREDITOS_IA'
    when p.tipo::text = 'PAQUETE_CONVERSACIONES_WHATSAPP' then 'WHATSAPP_PAQUETE'
    when p.metadata->>'concepto' in ('PLAN', 'UPGRADE', 'STAFF_EXTRA', 'SEDE_EXTRA', 'MI_MARCA', 'ADS_RECARGA', 'FE_ADICIONAL') then p.metadata->>'concepto'
    when p.tipo::text = 'SUSCRIPCION' and p.metadata->>'concepto' is null and p.metadata->>'plan_codigo_nuevo' is not null then 'UPGRADE'
    else null end
$$;
revoke all on function public._fiscal_concepto(public.pago) from public, anon, authenticated;

-- 3. Un cobro de este adicional no cuenta como «pago de plan en proceso» ni bloquea la factura del plan.
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.bold_solicitar_pago_plan(uuid, public.plan_codigo, text)'::regprocedure);
  v_new := replace(v_def, $q$'SEDE_EXTRA', 'ADS_RECARGA')$q$, $q$'SEDE_EXTRA', 'ADS_RECARGA', 'FE_ADICIONAL')$q$);
  if v_new = v_def then raise exception 'No se pudo parchear bold_solicitar_pago_plan'; end if;
  execute v_new;
  v_def := pg_get_functiondef('public.bold_registrar_enlace(uuid, text, text, text, boolean, text, timestamptz)'::regprocedure);
  v_new := replace(v_def, $q$v_pago.metadata->>'concepto' <> 'PLAN'$q$, $q$coalesce(v_pago.metadata->>'concepto', '') not in ('PLAN', 'FE_ADICIONAL')$q$);
  if v_new = v_def then raise exception 'No se pudo parchear bold_registrar_enlace'; end if;
  execute v_new;
end $$;

-- 4. Solicitud del cobro (con la sesión de la persona; el servidor luego crea el enlace de Bold).
create or replace function public.bold_solicitar_pago_fe_adicional(p_negocio_id uuid)
returns public.pago language plpgsql security definer set search_path = public as $$
declare v_negocio public.negocio; v_precio numeric; v_pago public.pago; v_ad public.fe_adicional;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not public.bold_habilitado() then raise exception 'BOLD_NO_DISPONIBLE'; end if;
  select * into v_negocio from public.negocio where id = p_negocio_id;
  if not found or not coalesce(public.is_barberia_de(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  if v_negocio.estado <> 'ACTIVO' then raise exception 'NEGOCIO_NO_ACTIVO'; end if;
  if coalesce(v_negocio.pais_codigo, 'CO') <> 'CO' then raise exception 'PAIS_SIN_PASARELA'; end if;
  -- Serializa por negocio: dos clics no crean dos cobros.
  perform pg_advisory_xact_lock(hashtextextended('fe-adicional-pago:' || p_negocio_id::text, 0));
  select * into v_ad from public.fe_adicional where negocio_id = p_negocio_id;
  if found and v_ad.estado = 'SUSPENDIDO' then raise exception 'ADICIONAL_SUSPENDIDO'; end if;
  -- Renovar solo en los 7 días previos al vencimiento (evita pagar de más por accidente).
  if found and v_ad.estado = 'ACTIVO' and v_ad.activo_hasta is not null and v_ad.activo_hasta > now() + interval '7 days' then
    raise exception 'AUN_NO_TOCA_RENOVAR';
  end if;
  select ap.precio_mensual into v_precio from public.addon_precio ap
   where ap.addon_codigo = 'FACTURACION_ELECTRONICA' and ap.pais_codigo = coalesce(v_negocio.pais_codigo, 'CO');
  if v_precio is null or v_precio <= 0 then raise exception 'ADDON_SIN_PRECIO'; end if;

  select * into v_pago from public.pago
   where negocio_id = p_negocio_id and tipo = 'SUSCRIPCION' and estado = 'PENDIENTE' and metadata->>'concepto' = 'FE_ADICIONAL'
   order by created_at desc limit 1;
  if found then
    if v_pago.pasarela <> 'BOLD' then raise exception 'PAGO_EN_PROCESO_OTRO_PROVEEDOR'; end if;
    if v_pago.monto = v_precio and v_pago.created_at > now() - interval '2 hours' then return v_pago; end if;
    -- Un cobro viejo (precio distinto o vencido): se cierra y se crea uno nuevo; si Bold lo cobrara tarde, queda en revisión.
    update public.pago set estado = 'RECHAZADO', procesado_at = now(), updated_at = now(),
           metadata = metadata || jsonb_build_object('cerrado_por', 'REEMPLAZADO')
     where id = v_pago.id;
  end if;

  perform public.fe_adicional_solicitar(p_negocio_id);                    -- deja el adicional en PENDIENTE_PAGO (nunca ACTIVO)
  insert into public.pago (negocio_id, tipo, monto, estado, pasarela, metadata)
  values (p_negocio_id, 'SUSCRIPCION', v_precio, 'PENDIENTE', 'BOLD',
          jsonb_build_object('concepto', 'FE_ADICIONAL', 'proveedor', 'BOLD', 'periodo', 'MENSUAL'))
  returning * into v_pago;
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id, payload_despues)
  values ('pago', v_pago.id, 'PAGO_FE_ADICIONAL_SOLICITADO', 'BARBERIA', auth.uid(), p_negocio_id,
          jsonb_build_object('monto', v_precio, 'proveedor', 'BOLD'));
  return v_pago;
end $$;
revoke all on function public.bold_solicitar_pago_fe_adicional(uuid) from public, anon, authenticated;
grant execute on function public.bold_solicitar_pago_fe_adicional(uuid) to authenticated, service_role;

-- 5. Aplicación del resultado verificado: el adicional se activa SOLO aquí. El resto de conceptos sigue su ruta anterior.
do $$
begin
  if not exists (select 1 from pg_proc where proname = '_aplicar_evento_pago_plataforma' and pronamespace = 'public'::regnamespace) then
    alter function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) rename to _aplicar_evento_pago_plataforma;
  end if;
end $$;
revoke all on function public._aplicar_evento_pago_plataforma(uuid, text, public.pago_estado, jsonb) from public, anon, authenticated, service_role;

create or replace function public.aplicar_evento_pago(p_pago_id uuid, p_id_transaccion text, p_estado public.pago_estado, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pago public.pago; v_tx text := nullif(btrim(coalesce(p_id_transaccion, '')), ''); v_monto numeric;
begin
  select * into v_pago from public.pago where id = p_pago_id for update;
  if not found or coalesce(v_pago.metadata->>'concepto', '') <> 'FE_ADICIONAL' then
    return public._aplicar_evento_pago_plataforma(p_pago_id, p_id_transaccion, p_estado, p_payload);
  end if;

  if v_pago.estado in ('APROBADO', 'REEMBOLSADO', 'REEMBOLSADO_PARCIAL', 'EN_DISPUTA') then
    return jsonb_build_object('procesado', false, 'motivo', 'YA_PROCESADO', 'estado', v_pago.estado, 'requiere_reembolso', false);
  end if;
  if p_estado = 'RECHAZADO' then
    update public.pago set estado = 'RECHAZADO', id_transaccion_pasarela = coalesce(id_transaccion_pasarela, v_tx),
           payload_pasarela = p_payload, procesado_at = coalesce(procesado_at, now()), updated_at = now()
     where id = p_pago_id and estado = 'PENDIENTE';
    return jsonb_build_object('procesado', true, 'estado', 'RECHAZADO', 'requiere_reembolso', false);
  end if;
  if p_estado <> 'APROBADO' then return jsonb_build_object('procesado', false, 'motivo', 'ESTADO_NO_APLICABLE', 'requiere_reembolso', false); end if;
  if v_tx is null then return jsonb_build_object('procesado', false, 'motivo', 'TRANSACCION_NO_COINCIDE', 'requiere_reembolso', false); end if;

  -- Un cobro cerrado (reemplazado o rechazado) que Bold aprueba tarde NO activa nada: queda en revisión humana.
  if v_pago.estado <> 'PENDIENTE' then
    perform public.pago_revision_abrir(p_pago_id, 'PAGO_TARDIO_SUSTITUIDO', v_tx, jsonb_build_object('concepto', 'FE_ADICIONAL'));
    return jsonb_build_object('procesado', false, 'motivo', 'PAGO_TARDIO_EN_REVISION', 'requiere_reembolso', false);
  end if;
  begin v_monto := nullif(p_payload->>'transaction_amount', '')::numeric; exception when others then v_monto := null; end;
  if v_monto is null or v_monto <> v_pago.monto then
    perform public.pago_revision_abrir(p_pago_id, 'MONTO_NO_COINCIDE', v_tx, jsonb_build_object('esperado', v_pago.monto, 'informado', v_monto));
    return jsonb_build_object('procesado', false, 'motivo', 'MONTO_NO_COINCIDE', 'requiere_reembolso', false);
  end if;

  update public.pago set estado = 'APROBADO', id_transaccion_pasarela = v_tx, payload_pasarela = p_payload,
         procesado_at = now(), updated_at = now() where id = p_pago_id;
  -- La referencia es la transacción de Bold: si llegara dos veces (webhook + consulta) no se acredita otro mes.
  perform public.fe_adicional_confirmar_pago(v_pago.negocio_id, 'BOLD:' || v_tx, v_pago.monto);
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, negocio_id, payload_despues)
  values ('pago', p_pago_id, 'PAGO_FE_ADICIONAL_APROBADO', 'SISTEMA', v_pago.negocio_id, jsonb_build_object('id_transaccion', v_tx, 'monto', v_pago.monto));
  return jsonb_build_object('procesado', true, 'estado', 'APROBADO', 'requiere_reembolso', false);
end $$;
revoke all on function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) from public, anon, authenticated;
grant execute on function public.aplicar_evento_pago(uuid, text, public.pago_estado, jsonb) to service_role;
