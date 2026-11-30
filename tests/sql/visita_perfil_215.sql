-- Prueba de 215 (H-009): registrar_visita_perfil valida negocio y campaña y limita la frecuencia. Termina en ROLLBACK.
begin;
do $$
declare
  v_neg uuid; v_otro uuid; v_camp uuid; v_antes int; v_n int; i int;
begin
  select id into v_neg from public.negocio order by created_at limit 1;
  select id into v_otro from public.negocio where id <> v_neg order by created_at limit 1;
  if v_neg is null then raise exception 'sin negocio para la prueba'; end if;
  delete from public.limite_tasa_evento where clave like 'visita:%';

  -- 1) Negocio inexistente: no inserta y no lanza.
  select count(*) into v_antes from public.negocio_visita_perfil;
  perform public.registrar_visita_perfil(gen_random_uuid(), null);
  select count(*) into v_n from public.negocio_visita_perfil;
  if v_n <> v_antes then raise exception 'FALLA 1: insertó visita de un negocio inexistente'; end if;

  -- 2) Negocio válido sin sesión: inserta una vez.
  perform public.registrar_visita_perfil(v_neg, null);
  select count(*) into v_n from public.negocio_visita_perfil;
  if v_n <> v_antes + 1 then raise exception 'FALLA 2: no insertó la visita válida'; end if;

  -- 3) Campaña de OTRO negocio: la visita cuenta pero sin campaña.
  if v_otro is not null then
    insert into public.campana_publicitaria (negocio_id, formato, presupuesto_diario, presupuesto_total, estado, fecha_inicio, fecha_fin)
      select v_otro, formato, presupuesto_diario, presupuesto_total, estado, fecha_inicio, fecha_fin from public.campana_publicitaria limit 1;
  end if;
  select id into v_camp from public.campana_publicitaria where negocio_id = v_otro limit 1;
  if v_camp is not null then
    perform public.registrar_visita_perfil(v_neg, v_camp);
    if exists (select 1 from public.negocio_visita_perfil where negocio_id = v_neg and campana_id = v_camp) then
      raise exception 'FALLA 3: aceptó una campaña de otro negocio';
    end if;
  end if;

  -- 4) Límite: sin sesión, 600/min por negocio. Se llenan 599 más y la siguiente se descarta.
  delete from public.limite_tasa_evento where clave = 'visita:a:' || v_neg::text;
  for i in 1..600 loop perform public.consumir_cupo('visita:a:' || v_neg::text, 600, 60); end loop;
  select count(*) into v_antes from public.negocio_visita_perfil;
  perform public.registrar_visita_perfil(v_neg, null);
  select count(*) into v_n from public.negocio_visita_perfil;
  if v_n <> v_antes then raise exception 'FALLA 4: no aplicó el límite de frecuencia'; end if;

  raise notice 'OK 215 visita perfil: negocio inexistente, campaña ajena y límite';
end $$;
rollback;
