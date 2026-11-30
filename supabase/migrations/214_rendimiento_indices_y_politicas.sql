-- 214 · Rendimiento (H-12): índices en claves foráneas sin cubrir y `auth.uid()` evaluado una vez por consulta
-- en tres políticas de lectura. No cambia quién puede ver qué: la condición es idéntica, solo se envuelve
-- `auth.uid()` en `(select auth.uid())` para que Postgres lo calcule una sola vez (initplan).

-- 1) Índices de cobertura para claves foráneas (borrados/joins en cascada y filtros por FK).
create index if not exists comision_regla_reemplaza_id_idx          on public.comision_regla (reemplaza_id);
create index if not exists comision_regla_sede_id_idx               on public.comision_regla (sede_id);
create index if not exists comision_regla_servicio_id_idx           on public.comision_regla (servicio_id);
create index if not exists ganancia_ajuste_ganancia_id_idx          on public.ganancia_ajuste (ganancia_id);
create index if not exists ganancia_ajuste_liquidacion_id_idx       on public.ganancia_ajuste (liquidacion_id);
create index if not exists ganancia_ajuste_sede_id_idx              on public.ganancia_ajuste (sede_id);
create index if not exists ganancia_liquidacion_sede_id_idx         on public.ganancia_liquidacion (sede_id);
create index if not exists ganancia_liquidacion_item_liquidacion_idx on public.ganancia_liquidacion_item (liquidacion_id);
create index if not exists ganancia_pago_negocio_id_idx             on public.ganancia_pago (negocio_id);
create index if not exists ganancia_permiso_sede_id_idx             on public.ganancia_permiso (sede_id);
create index if not exists solicitud_ausencia_bloqueo_id_idx        on public.solicitud_ausencia (bloqueo_id);
create index if not exists solicitud_ausencia_decidido_por_idx      on public.solicitud_ausencia (decidido_por);
create index if not exists solicitud_horario_decidido_por_idx       on public.solicitud_horario (decidido_por);
create index if not exists solicitud_horario_sede_id_idx            on public.solicitud_horario (sede_id);
create index if not exists soporte_mensaje_negocio_id_idx           on public.soporte_mensaje (negocio_id);
create index if not exists soporte_mensaje_remitente_id_idx         on public.soporte_mensaje (remitente_id);

-- 2) Políticas: misma lógica, `auth.uid()` como subconsulta (ALTER POLICY conserva roles y comando).
alter policy sel on public.ganancia_permiso
  using ((usuario_id = (select auth.uid())) or is_barberia_de(negocio_id));

alter policy sel on public.ganancia_revision
  using ((staff_id = (select auth.uid())) or _gan_permiso(negocio_id, sede_id, 'novedades'::text) or _gan_soporte_activo(negocio_id));

alter policy sel on public.soporte_acceso_ganancias
  using (is_barberia_de(negocio_id) or (agente_id = (select auth.uid())));
