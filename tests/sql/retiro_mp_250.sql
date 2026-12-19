-- Prueba de 250 (corre dentro de la transacción de correr_250.sh, después de la migración).
do $$
declare v int; v_neg uuid; v_p uuid; v_r uuid; v_st text;
begin
  -- Objetos eliminados
  if to_regclass('public.conexion_pago_negocio') is not null or to_regclass('public.oauth_estado') is not null
     or to_regclass('public.conexion_pago_evento') is not null then raise exception 'FALLO: tablas de conexión siguen existiendo'; end if;
  select count(*) into v from information_schema.columns where table_name='pago' and column_name='conexion_pago_id';
  if v <> 0 then raise exception 'FALLO: pago.conexion_pago_id sigue existiendo'; end if;
  select count(*) into v from pg_proc where pronamespace='public'::regnamespace and proname in ('oauth_iniciar','oauth_consumir','conexion_guardar','conexion_pago_estado','negocio_cobra_con_mercadopago');
  if v <> 0 then raise exception 'FALLO: quedan funciones de conexión (%)', v; end if;

  -- Mercado Pago ya no admite cobros nuevos (el trigger BEFORE INSERT lo bloquea)
  select id into v_neg from public.negocio limit 1;
  begin
    insert into public.pago (negocio_id, monto, tipo, pasarela, estado) values (v_neg, 1000, 'SENA', 'MERCADOPAGO', 'PENDIENTE');
    raise exception 'FALLO: se pudo insertar un pago de Mercado Pago';
  exception when others then
    if sqlerrm <> 'MERCADOPAGO_RETIRADO' then raise exception 'FALLO: error inesperado %', sqlerrm; end if;
  end;

  -- Los pagos históricos de Mercado Pago siguen legibles por el libro
  if public._libro_proveedor('MERCADOPAGO') is null then raise exception 'FALLO: _libro_proveedor ya no mapea MERCADOPAGO'; end if;

  -- reembolso_marcar_manual: solo service_role
  select id into v_r from public.reembolso limit 1;
  if v_r is not null then
    begin perform public.reembolso_marcar_manual(v_r, 'x'); raise exception 'FALLO: sin service_role debió fallar';
    exception when others then if sqlerrm <> 'NO_AUTORIZADO' then raise exception 'FALLO: %', sqlerrm; end if; end;
  end if;
  select count(*) into v from information_schema.routine_privileges
   where routine_name='reembolso_marcar_manual' and grantee in ('PUBLIC','anon','authenticated');
  if v <> 0 then raise exception 'FALLO: reembolso_marcar_manual con permisos de más'; end if;
  raise notice 'OK 250';
end $$;
