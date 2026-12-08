-- 222 · Retiro de la venta de créditos de IA (decisión del propietario, 2026-12-05).
-- La venta queda suspendida hasta una fase posterior. No se borran datos: saldos, consumos y pagos históricos se conservan,
-- y la asignación mensual incluida en el plan (otorgar_creditos_plan_mensual) no cambia.
-- Reactivarla exige una migración nueva y aprobada. Reversión: 222_retiro_venta_creditos_ia_REVERSION.sql.txt
begin;

-- 1. Ningún paquete a la venta, y la tabla impide volver a activar uno.
update public.ai_paquete_creditos set activo = false where activo;
alter table public.ai_paquete_creditos alter column activo set default false;
alter table public.ai_paquete_creditos drop constraint if exists ai_paquete_creditos_venta_retirada;
alter table public.ai_paquete_creditos add constraint ai_paquete_creditos_venta_retirada check (not activo);

-- 2. La función de compra rechaza siempre y deja de ser ejecutable desde el producto.
create or replace function public.comprar_paquete_creditos_ia(p_negocio_id uuid, p_paquete_id uuid)
returns public.pago
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'VENTA_CREDITOS_IA_RETIRADA';
end;
$$;
revoke execute on function public.comprar_paquete_creditos_ia(uuid, uuid) from public, anon, authenticated;

-- 3. El precio y estado de los paquetes ya no se editan desde el producto.
revoke execute on function public.actualizar_paquete_creditos_ia(uuid, numeric, boolean) from public, anon, authenticated;

-- 4. Pagos de este concepto que ya existían sin cobrar: se rechazan para que nadie los pague después (checkout abierto antes de la 222).
-- Los APROBADOS, reembolsados y en disputa son historia y no se tocan.
update public.pago set estado = 'RECHAZADO' where tipo = 'PAQUETE_CREDITOS_IA' and estado = 'PENDIENTE';

-- 5. Última barrera: ni nace un pago de este concepto ni un pago existente puede pasar a APROBADO (webhook, conciliación o rol de servicio).
-- Si Mercado Pago aún notificara un cobro de un checkout viejo, la aprobación se rechaza en vez de acreditar créditos: el dinero se devuelve a mano.
create or replace function public.trg_pago_sin_venta_creditos_ia()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.tipo = 'PAQUETE_CREDITOS_IA' and (
       tg_op = 'INSERT'
       or old.tipo is distinct from new.tipo
       or (new.estado = 'APROBADO' and old.estado is distinct from 'APROBADO')
     ) then
    raise exception 'VENTA_CREDITOS_IA_RETIRADA';
  end if;
  return new;
end;
$$;
revoke execute on function public.trg_pago_sin_venta_creditos_ia() from public, anon, authenticated;

drop trigger if exists pago_sin_venta_creditos_ia on public.pago;
create trigger pago_sin_venta_creditos_ia
  before insert or update of tipo, estado on public.pago
  for each row execute function public.trg_pago_sin_venta_creditos_ia();

commit;
