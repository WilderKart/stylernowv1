-- 216 · Dos endurecimientos hallados por las suites de regresión contra la base limpia (tests/sql/rls_cross_tenant.sql y
-- tests/sql/seguridad_regresion.sql). Ambos existen igual en producción.
--
-- 1) `negocio_medio_pago_directo` tenía `negocio_id` pero no el disparador que impide reasignarlo (todas las demás tablas
--    multi-negocio lo tienen: `trg_negocio_id_inmutable`). Con él, un usuario autenticado no puede mover una fila a otro negocio.
-- 2) `soporte_ganancias_revocar` comparaba `not (is_barberia_de(...) or s.agente_id = auth.uid())`. Si `agente_id` es NULL (solicitud
--    aún sin agente) y el llamador no es dueño del negocio, la condición vale NULL, `IF` la trata como falsa y NO lanzaba
--    NO_AUTORIZADO: cualquier usuario con sesión podía rechazar o revocar esa solicitud. Se envuelve en coalesce(..., false).

-- 1) Disparador anti-reasignación (idempotente).
drop trigger if exists trg_negocio_id_inmutable on public.negocio_medio_pago_directo;
create trigger trg_negocio_id_inmutable
  before update on public.negocio_medio_pago_directo
  for each row execute function public.proteger_negocio_id_inmutable();

-- 2) Autorización a prueba de NULL. Misma firma: no se crea sobrecarga.
create or replace function public.soporte_ganancias_revocar(p_acceso uuid, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare s public.soporte_acceso_ganancias;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into s from public.soporte_acceso_ganancias where id = p_acceso for update;
  if not found then raise exception 'NO_ENCONTRADA'; end if;
  if not coalesce(public.is_barberia_de(s.negocio_id) or s.agente_id = auth.uid(), false) then raise exception 'NO_AUTORIZADO'; end if;
  if s.estado in ('REVOCADO', 'EXPIRADO', 'RECHAZADO') then return; end if;
  update public.soporte_acceso_ganancias set estado = case when s.estado = 'SOLICITADO' then 'RECHAZADO' else 'REVOCADO' end, revocado_por = auth.uid(), revocado_at = now() where id = p_acceso;
  perform public._auditar('soporte_acceso_ganancias', p_acceso, 'SOPORTE_GANANCIAS_CERRADO', s.negocio_id, null, null, p_motivo);
end $function$;

-- Los permisos de la función no cambian con CREATE OR REPLACE; se reafirman por si acaso (los tres roles, ver memoria de REVOKE).
revoke all on function public.soporte_ganancias_revocar(uuid, text) from public, anon;
grant execute on function public.soporte_ganancias_revocar(uuid, text) to authenticated, service_role;

-- 3) Defensa en profundidad (no explotables hoy: `vinculo_staff_negocio.staff_id` es NOT NULL y `soporte_ganancias_tomar` ya guarda
--    `agente_id is not null`), pero la suite seguridad_regresion exige que ninguna autorización dependa de un NULL. Lógica idéntica.
create or replace function public.solicitar_ausencia(p_vinculo_id uuid, p_inicio timestamp with time zone, p_fin timestamp with time zone, p_tipo text, p_motivo text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v public.vinculo_staff_negocio; v_sol uuid; v_bloq uuid;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v from public.vinculo_staff_negocio where id = p_vinculo_id and estado = 'ACTIVO';
  if not found or coalesce(v.staff_id <> auth.uid(), true) then raise exception 'NO_AUTORIZADO'; end if;
  if p_fin <= p_inicio then raise exception 'RANGO_INVALIDO'; end if;
  if p_fin <= now() then raise exception 'RANGO_EN_EL_PASADO'; end if;
  if coalesce(p_tipo, 'PERMISO') not in ('PERMISO', 'VACACIONES', 'INCAPACIDAD', 'OTRO') then raise exception 'TIPO_INVALIDO'; end if;
  perform public._exigir_operativo(v.negocio_id);

  if not public._vinculo_exige_aprobacion(p_vinculo_id) then
    insert into public.bloqueo_ausencia (vinculo_id, fecha_inicio, fecha_fin, motivo)
    values (p_vinculo_id, p_inicio, p_fin, nullif(btrim(p_motivo), '')) returning id into v_bloq;
    insert into public.solicitud_ausencia (vinculo_id, negocio_id, tipo, fecha_inicio, fecha_fin, motivo, estado, decidido_por, decidido_at, bloqueo_id)
    values (p_vinculo_id, v.negocio_id, coalesce(p_tipo, 'PERMISO'), p_inicio, p_fin, nullif(btrim(p_motivo), ''), 'APROBADA', auth.uid(), now(), v_bloq);
    return 'APROBADA';
  end if;

  if (select count(*) from public.solicitud_ausencia where vinculo_id = p_vinculo_id and estado = 'PENDIENTE') >= 5 then
    raise exception 'DEMASIADAS_SOLICITUDES_PENDIENTES';
  end if;
  insert into public.solicitud_ausencia (vinculo_id, negocio_id, tipo, fecha_inicio, fecha_fin, motivo)
  values (p_vinculo_id, v.negocio_id, coalesce(p_tipo, 'PERMISO'), p_inicio, p_fin, nullif(btrim(p_motivo), '')) returning id into v_sol;
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id)
  values ('solicitud_ausencia', v_sol, 'AUSENCIA_SOLICITADA', 'STAFF', auth.uid(), v.negocio_id);
  perform public._avisar_decisores(p_vinculo_id, 'SISTEMA', 'Nueva solicitud de ausencia',
    public._nombre_vinculo(p_vinculo_id) || ' solicitó una ausencia (' || coalesce(p_tipo, 'PERMISO') || '). Revísala en Staff.', 'aus-sol:' || v_sol::text);
  return 'PENDIENTE';
end $function$;

create or replace function public.solicitar_cambio_horario(p_vinculo_id uuid, p_sede_id uuid, p_dias jsonb)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v public.vinculo_staff_negocio; v_sol uuid;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v from public.vinculo_staff_negocio where id = p_vinculo_id and estado = 'ACTIVO';
  if not found or coalesce(v.staff_id <> auth.uid(), true) then raise exception 'NO_AUTORIZADO'; end if;
  if not exists (select 1 from public.sede where id = p_sede_id and negocio_id = v.negocio_id) then raise exception 'SEDE_INVALIDA'; end if;
  perform public._validar_semana(p_dias);
  perform public._exigir_operativo(v.negocio_id);

  if not public._vinculo_exige_aprobacion(p_vinculo_id) then
    perform public._aplicar_semana(p_vinculo_id, p_sede_id, p_dias);
    return 'APROBADA';
  end if;

  update public.solicitud_horario set estado = 'CANCELADA', decidido_at = now()
   where vinculo_id = p_vinculo_id and sede_id = p_sede_id and estado = 'PENDIENTE';  -- una sola propuesta vigente
  insert into public.solicitud_horario (vinculo_id, negocio_id, sede_id, propuesta)
  values (p_vinculo_id, v.negocio_id, p_sede_id, p_dias) returning id into v_sol;
  insert into public.evento_auditoria (entidad_tipo, entidad_id, accion, actor_tipo, actor_id, negocio_id)
  values ('solicitud_horario', v_sol, 'HORARIO_SOLICITADO', 'STAFF', auth.uid(), v.negocio_id);
  perform public._avisar_decisores(p_vinculo_id, 'SISTEMA', 'Cambio de horario por aprobar',
    public._nombre_vinculo(p_vinculo_id) || ' propuso un cambio en su horario. Revísalo en Staff.', 'hor-sol:' || v_sol::text);
  return 'PENDIENTE';
end $function$;

create or replace function public.soporte_ganancias_tomar(p_acceso uuid)
returns timestamp with time zone
language plpgsql
security definer
set search_path to 'public'
as $function$
declare s public.soporte_acceso_ganancias;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  select * into s from public.soporte_acceso_ganancias where id = p_acceso for update;
  if not found or s.estado <> 'AUTORIZADO' or s.expira_at <= now() or s.revocado_at is not null then raise exception 'ACCESO_NO_VIGENTE'; end if;
  if coalesce(s.agente_id <> auth.uid(), false) then raise exception 'ACCESO_YA_TOMADO'; end if;
  if s.agente_id is null then
    update public.soporte_acceso_ganancias set agente_id = auth.uid(), iniciado_at = now() where id = p_acceso;
    perform public._auditar('soporte_acceso_ganancias', p_acceso, 'SOPORTE_GANANCIAS_INICIADO', s.negocio_id, null, jsonb_build_object('agente', auth.uid()), null);
  end if;
  return s.expira_at;
end $function$;
