-- 225 — Con pago directo, la devolución separa el anticipo del resto pagado aunque el negocio no tenga «pago completo en la app».
--
-- Problema: con transferencia directa el cliente puede reportar el anticipo, el total o un valor intermedio. `cancelar_reserva` y la
-- pantalla (src/lib/pagos/devolucion.ts) toman como anticipo `reserva.monto_anticipo_base`, que la 207 solo llena cuando el negocio
-- activó `pago_completo_en_app`. Si estaba vacío, TODO lo pagado contaba como anticipo: en una cancelación tardía la devolución salía
-- en $0 aunque el cliente hubiera pagado el servicio completo (los términos dicen que el resto del servicio siempre se devuelve).
--
-- Corrección: al registrar un pago directo, si la reserva no tiene anticipo base, se fija en su anticipo exigido (`monto_sena`).
-- Así `cancelar_reserva` (sin cambios) devuelve: exceso sobre el anticipo + anticipo × % de la política. Se rellenan las reservas
-- existentes con pago directo no rechazado. Las reservas pagadas por pasarela no cambian.

create or replace function public._pago_directo_fija_anticipo_base()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.metodo = 'TRANSFERENCIA_DIRECTA' then
    update public.reserva
       set monto_anticipo_base = greatest(coalesce(monto_sena, 0), 0)
     where id = new.reserva_id and monto_anticipo_base is null;
  end if;
  return new;
end $$;
revoke all on function public._pago_directo_fija_anticipo_base() from public, anon, authenticated;

drop trigger if exists pago_reserva_fija_anticipo_base on public.pago_reserva;
create trigger pago_reserva_fija_anticipo_base
  after insert on public.pago_reserva
  for each row execute function public._pago_directo_fija_anticipo_base();

-- Relleno de las reservas que ya tienen un pago directo.
update public.reserva r
   set monto_anticipo_base = greatest(coalesce(r.monto_sena, 0), 0)
 where r.monto_anticipo_base is null
   and exists (select 1 from public.pago_reserva p
                where p.reserva_id = r.id and p.metodo = 'TRANSFERENCIA_DIRECTA' and p.estado <> 'RECHAZADO');
