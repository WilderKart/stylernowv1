-- Pruebas de 246 (preparación automática, correos, alertas, búsqueda). Se ejecuta a continuación de las de 243 (mismas fixtures y ayudantes);
-- ver tests/sql/correr_246.sh. SOLO base LOCAL, dentro de la transacción con ROLLBACK de la corrida.

-- Fixtures nuevas: otra venta completada del negocio A, con perfil «siempre emitir» y ficha fiscal del cliente.
select public._t_yo();
update public.fe_perfil_tributario set siempre_emitir = true where negocio_id = '00000000-0000-0000-0243-0000000001a0';
insert into public.reserva (id, cliente_id, negocio_id, sede_id, staff_id, hora_inicio, hora_fin, estado, monto_total, monto_sena)
values ('00000000-0000-0000-0243-000000000a07', '00000000-0000-0000-0243-0000000000c1', '00000000-0000-0000-0243-0000000001a0', '00000000-0000-0000-0243-0000000002a0',
        '00000000-0000-0000-0243-0000000000b1', now() - interval '30 minutes', now(), 'EN_CURSO', 50000, 0);
insert into public.reserva_servicio (reserva_id, servicio_id, precio_congelado_unitario) values ('00000000-0000-0000-0243-000000000a07', '00000000-0000-0000-0243-0000000004a1', 50000);
select public._t_como('00000000-0000-0000-0243-0000000000a1');
select count(public.completar_venta_pos('00000000-0000-0000-0243-000000000a07'::uuid, '[]'::jsonb, 'EFECTIVO', 0, 'EFECTIVO', 0));
select public.fe_cliente_fiscal_guardar('00000000-0000-0000-0243-0000000001a0', '00000000-0000-0000-0243-0000000000c1',
  '{"tipo_documento":"CC","numero":"1020304050","razon_social":"Ana Perez","email":"ana@test.co"}'::jsonb);
select public._t_yo();

-- 1 · Preparación automática: crea BORRADOR (nunca EN_COLA), no duplica, solo el servidor la ejecuta
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ begin perform public._t_rechaza('el dueño no dispara la preparación automática', $q$select public.fe_preparar_automaticas(10)$q$, 'NO_AUTORIZADO'); end $$;
select public._t_servicio();
do $$ declare n integer; d public.fe_documento; begin
  n := public.fe_preparar_automaticas(10);
  select * into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a07' and tipo = 'FACTURA';
  perform public._t_igual('se preparó un borrador', d.estado, 'BORRADOR');
  perform public._t_igual('origen automático', d.origen, 'AUTOMATICA');
  perform public._t_igual('datos del cliente reutilizados', d.comprador ->> 'numero', '1020304050');
  perform public._t_igual('segunda corrida no duplica', public.fe_preparar_automaticas(10), 0);
  perform public._t_igual('nada quedó en cola sin confirmación humana', (select count(*)::int from public.fe_documento where estado = 'EN_COLA' and reserva_id = '00000000-0000-0000-0243-000000000a07'), 0);
  perform public._t_igual('la identidad del servicio se restauró', auth.role(), 'service_role');
  raise notice 'OK 246-1 preparación automática (borradores: %)', n;
end $$;
select public._t_yo();

-- 2 · Confirmación humana → cola → aceptada (simulada por el servidor) → correo automático idempotente → reenvío manual
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare d public.fe_documento; begin
  select * into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a07' and tipo = 'FACTURA';
  d := public.fe_confirmar_emision(d.id);
  perform public._t_igual('confirmada por una persona: en cola', d.estado, 'EN_COLA');
end $$;
select public._t_servicio();
do $$ declare d public.fe_documento; c uuid; begin
  select * into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a07' and tipo = 'FACTURA';
  perform public.fe_correo_encolar_aceptadas();   -- absorbe las aceptadas de las pruebas anteriores
  perform public._t_igual('a07 aún no tiene correo', (select count(*)::int from public.fe_correo where documento_id = d.id), 0);
  perform public.fe_registrar_resultado(d.id, 'ACEPTADA', gen_random_uuid(), 'CUFE-DE-PRUEBA-0001', null, null, null, 'ev-246-1');
  perform public._t_igual('aceptada genera un correo', public.fe_correo_encolar_aceptadas(), 1);
  perform public._t_igual('no se duplica el correo automático', public.fe_correo_encolar_aceptadas(), 0);
  select x.id into c from public.fe_correo x where x.documento_id = d.id and x.tipo = 'FACTURA_CLIENTE';
  perform public.fe_correo_tomar(50);
  perform public.fe_correo_resultado(c, false, null, 'RESEND_500');
  perform public._t_igual('un fallo reintenta (sigue pendiente)', (select estado from public.fe_correo where id = c), 'PENDIENTE');
  perform public.fe_correo_resultado(c, true, 're_123', null);
  perform public.fe_correo_resultado(c, false, null, 'tardío');
  perform public._t_igual('enviado no vuelve atrás', (select estado from public.fe_correo where id = c), 'ENVIADO');
  raise notice 'OK 246-2 correo automático';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare d uuid; n0 integer; c public.fe_correo; begin
  select id into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a07' and tipo = 'FACTURA';
  select count(*) into n0 from public.fe_documento;
  c := public.fe_correo_reenviar(d, null);
  perform public._t_igual('reenvío es un correo nuevo', c.tipo, 'REENVIO');
  perform public._t_igual('reenviar NO crea otra factura', (select count(*)::int from public.fe_documento), n0);
  perform public._t_rechaza('correo inválido', format($q$select public.fe_correo_reenviar(%L, 'no-es-correo')$q$, d), 'CORREO_INVALIDO');
  raise notice 'OK 246-2b reenvío';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000d1');
do $$ declare d uuid; begin
  select id into d from public.fe_documento limit 1;
  perform public._t_igual('B no ve correos de A', (select count(*)::int from public.fe_correo), 0);
end $$;
select public._t_yo();
do $$ declare d uuid; begin
  select id into d from public.fe_documento where reserva_id = '00000000-0000-0000-0243-000000000a07' and tipo = 'FACTURA';
  perform public._t_como('00000000-0000-0000-0243-0000000000d1');
  perform public._t_rechaza('B no reenvía facturas de A', format($q$select public.fe_correo_reenviar(%L, null)$q$, d), 'NO_AUTORIZADO');
  perform public._t_yo();
end $$;

-- 3 · Alertas: deduplicadas, solo el SuperAdmin las ve y gestiona
select public._t_servicio();
do $$ declare a uuid; b uuid; begin
  a := public.fe_alerta_emitir('KIAI_CREDENCIALES', 'CRITICA', 'KIAI rechazó la clave', '{}'::jsonb, 'CRED');
  b := public.fe_alerta_emitir('KIAI_CREDENCIALES', 'CRITICA', 'KIAI rechazó la clave', '{}'::jsonb, 'CRED');
  perform public._t_igual('misma clave = misma alerta', a, b);
  perform public._t_igual('cuenta ocurrencias', (select ocurrencias from public.fe_alerta where id = a), 2);
  perform public.fe_alertas_evaluar();
  perform public._t_igual('hay alertas por notificar', (select count(*)::int from public.fe_alertas_por_notificar()) >= 1, true);
  perform public.fe_alertas_marcar_notificadas(array(select id from public.fe_alertas_por_notificar()));
  perform public._t_igual('ya notificadas', (select count(*)::int from public.fe_alertas_por_notificar()), 0);
  raise notice 'OK 246-3 alertas';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ begin
  perform public._t_igual('el dueño no ve alertas internas', (select count(*)::int from public.fe_alerta), 0);
  perform public._t_rechaza('el dueño no reconoce alertas', $q$select public.fe_alerta_reconocer(gen_random_uuid())$q$, 'NO_AUTORIZADO');
  perform public._t_rechaza('el dueño no cambia destinatarios', $q$select public.fe_alertas_config_guardar(array['x@y.co'], 6, 90)$q$, 'NO_AUTORIZADO');
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000e1');
do $$ declare a uuid; begin
  select id into a from public.fe_alerta where clave = 'CRED';
  perform public.fe_alerta_reconocer(a);
  perform public._t_igual('reconocida', (select estado from public.fe_alerta where id = a), 'RECONOCIDA');
  perform public.fe_alerta_resolver(a);
  perform public._t_igual('resuelta', (select estado from public.fe_alerta where id = a), 'RESUELTA');
  perform public._t_rechaza('correo de destino inválido', $q$select public.fe_alertas_config_guardar(array['malo'], 6, 90)$q$, 'CORREO_INVALIDO');
  perform public.fe_alertas_config_guardar(array['alertas@tawilstack.test'], 4, 85);
  perform public._t_igual('destinatarios guardados', (select alerta_correos from public.fe_config where id), array['alertas@tawilstack.test']);
  raise notice 'OK 246-3b gestión del SuperAdmin';
end $$;
select public._t_yo();

-- 4 · Búsqueda: filtros combinables, paginación y aislamiento
select public._t_como('00000000-0000-0000-0243-0000000000a1');
do $$ declare r jsonb; begin
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{}'::jsonb, 1, 2, 'fecha', 'desc');
  perform public._t_igual('pagina de 2', jsonb_array_length(r -> 'filas'), 2);
  perform public._t_igual('total cuenta todo', (r ->> 'total')::int >= 3, true);
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{"estado":"ACEPTADA","cliente":"1020304050"}'::jsonb);
  perform public._t_igual('estado + cliente (identificación)', (r ->> 'total')::int >= 1, true);
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{"cufe":"DE-PRUEBA-0001","tipo":"FACTURA"}'::jsonb);
  perform public._t_igual('cufe parcial', (r ->> 'total')::int, 1);
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{"estado":"RECHAZADA","cliente":"1020304050"}'::jsonb);
  perform public._t_igual('combinación sin resultados', (r ->> 'total')::int, 0);
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{"desde":"2000-01-01","hasta":"2000-01-02"}'::jsonb);
  perform public._t_igual('rango de fechas', (r ->> 'total')::int, 0);
  r := public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0', '{"profesional_id":"00000000-0000-0000-0243-0000000000b1","sede_id":"00000000-0000-0000-0243-0000000002a0"}'::jsonb);
  perform public._t_igual('sede + profesional', (r ->> 'total')::int >= 1, true);
  perform public._t_rechaza('no busca en otro negocio', $q$select public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001b0')$q$, 'NO_AUTORIZADO');
  raise notice 'OK 246-4 búsqueda';
end $$;
select public._t_como('00000000-0000-0000-0243-0000000000d1');
do $$ begin perform public._t_rechaza('B no busca en A', $q$select public.fe_documentos_buscar('00000000-0000-0000-0243-0000000001a0')$q$, 'NO_AUTORIZADO'); end $$;
select public._t_yo();
rollback;
