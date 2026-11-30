-- 215 · H-009: `registrar_visita_perfil` era SECURITY DEFINER, ejecutable por anon, sin validar el negocio ni la campaña
-- y sin límite de frecuencia (un script podía inflar visitas y el score de conversión de cualquier negocio).
-- Ahora: (1) ignora negocios inexistentes, (2) ignora la campaña si no pertenece a ese negocio, (3) limita la frecuencia
-- con el mecanismo existente `consumir_cupo` (migración 112). Sigue siendo silenciosa (no lanza): una visita rechazada
-- nunca debe romper la carga de la página pública. Misma firma, así que no hay sobrecarga nueva.

create or replace function public.registrar_visita_perfil(p_negocio_id uuid, p_campana_id uuid default null)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_clave text;
  v_campana uuid := null;
begin
  if p_negocio_id is null then return; end if;
  if not exists (select 1 from public.negocio where id = p_negocio_id) then return; end if;

  -- Una campaña solo cuenta si es de ese negocio.
  if p_campana_id is not null then
    select c.id into v_campana from public.campana_publicitaria c
     where c.id = p_campana_id and c.negocio_id = p_negocio_id;
  end if;

  -- Con sesión: 30 visitas por minuto por persona y negocio. Sin sesión no hay IP en SQL: tope global por negocio
  -- (600 por minuto), suficiente para el tráfico real y suficiente para acotar el abuso.
  if v_uid is not null then
    v_clave := 'visita:u:' || v_uid::text || ':' || p_negocio_id::text;
    if public.consumir_cupo(v_clave, 30, 60) > 0 then return; end if;
  else
    v_clave := 'visita:a:' || p_negocio_id::text;
    if public.consumir_cupo(v_clave, 600, 60) > 0 then return; end if;
  end if;

  insert into public.negocio_visita_perfil (negocio_id, cliente_id, campana_id)
  values (p_negocio_id, v_uid, v_campana);
end;
$$;

revoke all on function public.registrar_visita_perfil(uuid, uuid) from public, anon, authenticated;
grant execute on function public.registrar_visita_perfil(uuid, uuid) to anon, authenticated, service_role;
