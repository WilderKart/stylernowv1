-- 226 — Retención de comprobantes de pago directo (aprobada por el propietario el 2026-12-08).
-- El ARCHIVO del comprobante se elimina a los 18 meses de la fecha de la cita; el REGISTRO del pago (valor, estado, fechas y huella
-- SHA-256 del archivo) se conserva con los demás registros de pagos (hasta 10 años). Ver docs/pagos-directos/COMPROBANTES_VALIDACION_Y_RETENCION.md.
--
-- La base no borra archivos de Storage por SQL: el cron diario pide la lista (pago_directo_comprobantes_a_purgar_srv), borra los
-- archivos con la API de Storage y marca cada pago (pago_directo_marcar_comprobante_eliminado_srv). Solo service_role.

alter table public.pago_reserva add column if not exists comprobante_eliminado_at timestamptz;
comment on column public.pago_reserva.comprobante_eliminado_at is
  'Cuándo se eliminó el archivo del comprobante por la política de retención (18 meses desde la cita). La huella se conserva.';

create or replace function public.pago_directo_comprobantes_a_purgar_srv(p_limite integer default 100)
returns table (pago_id uuid, ruta text)
language sql stable security definer set search_path = public as $$
  select p.id, p.comprobante_url
    from public.pago_reserva p
    join public.reserva r on r.id = p.reserva_id
   where p.comprobante_url is not null
     and p.comprobante_eliminado_at is null
     and r.hora_inicio < now() - interval '18 months'
   order by r.hora_inicio
   limit greatest(least(coalesce(p_limite, 100), 500), 1);
$$;
revoke all on function public.pago_directo_comprobantes_a_purgar_srv(integer) from public, anon, authenticated;
grant execute on function public.pago_directo_comprobantes_a_purgar_srv(integer) to service_role;

create or replace function public.pago_directo_marcar_comprobante_eliminado_srv(p_pago_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.pago_reserva;
begin
  select * into p from public.pago_reserva where id = p_pago_id for update;
  if not found then raise exception 'PAGO_NO_ENCONTRADO'; end if;
  if p.comprobante_eliminado_at is not null then return; end if;
  if not exists (select 1 from public.reserva r where r.id = p.reserva_id and r.hora_inicio < now() - interval '18 months') then
    raise exception 'COMPROBANTE_AUN_EN_RETENCION';
  end if;
  update public.pago_reserva set comprobante_eliminado_at = now(), comprobante_url = null where id = p.id;
  perform public._auditar_pago('pago_reserva', p.id, 'COMPROBANTE_ELIMINADO_POR_RETENCION', p.negocio_id, 'retención 18 meses',
    jsonb_build_object('comprobante_url', p.comprobante_url), jsonb_build_object('comprobante_hash', p.comprobante_hash));
end $$;
revoke all on function public.pago_directo_marcar_comprobante_eliminado_srv(uuid) from public, anon, authenticated;
grant execute on function public.pago_directo_marcar_comprobante_eliminado_srv(uuid) to service_role;
