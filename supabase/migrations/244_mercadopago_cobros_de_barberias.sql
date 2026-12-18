-- 244 · Mercado Pago vuelve SOLO para cobros del cliente final a la barbería (cuenta de la barbería, OAuth por negocio).
--
-- Decisión del propietario (2026-12-18): dos proveedores con alcances separados.
--   · Bold            → todo lo que una barbería le paga a TAWILSTACK (suscripciones, adicionales, facturación electrónica…).
--   · Mercado Pago    → lo que el cliente final le paga a la barbería (anticipos, servicio completo, productos, gift cards, membresías),
--                       siempre con el token OAuth de la cuenta de ESA barbería. StylerNow no centraliza ni retiene dinero (0 % de comisión).
--   · Pago directo    → sigue disponible al mismo tiempo (llaves, Nequi, cuenta…); el cliente elige.
--
-- Qué cambia:
--   1. El bloqueo MERCADOPAGO_RETIRADO (229) se reemplaza por una regla de alcance: un `pago` con pasarela Mercado Pago solo puede ser de un
--      tipo cuyo beneficiario sea el NEGOCIO. Un cobro de TAWILSTACK (SUSCRIPCION, paquetes…) por Mercado Pago sigue prohibido.
--   2. Las conexiones OAuth por barbería vuelven a poder crearse.
--   3. `negocio_cobra_en_linea` = tiene un medio directo activo O tiene Mercado Pago conectado (antes solo lo primero).
--   4. `negocio_cobra_con_mercadopago`: ¿la barbería tiene su cuenta conectada en el entorno vigente?
--   5. `pagos_resumen_por_cuenta`: separación contable StylerNow vs barberías para el SuperAdmin (solo lectura).
-- Aditiva e idempotente. Sin cambios de RLS.


create or replace function public.trg_bloquear_mercadopago() returns trigger
language plpgsql set search_path = public as $$
declare v text;
begin
  if tg_table_name = 'pago' then
    v := upper(replace(coalesce(new.pasarela, ''), '_', ''));
    if v = 'MERCADOPAGO' and public.beneficiario_pago(new.tipo) is distinct from 'NEGOCIO' then
      -- El dinero de TAWILSTACK se cobra únicamente con Bold: nunca por la cuenta de Mercado Pago.
      raise exception 'MERCADOPAGO_SOLO_COBROS_DE_BARBERIA';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.trg_bloquear_mercadopago() from public, anon, authenticated;

-- Las conexiones por barbería se permiten de nuevo (el trigger de 229 sobre conexion_pago_negocio ya no aplica).
drop trigger if exists trg_bloquear_mercadopago on public.conexion_pago_negocio;

create or replace function public.negocio_cobra_con_mercadopago(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conexion_pago_negocio c
                  where c.negocio_id = p_negocio_id and c.proveedor = 'MERCADOPAGO' and c.estado = 'CONECTADA');
$$;
revoke all on function public.negocio_cobra_con_mercadopago(uuid) from public, anon, authenticated;
grant execute on function public.negocio_cobra_con_mercadopago(uuid) to anon, authenticated, service_role;

create or replace function public.negocio_cobra_en_linea(p_negocio_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.negocio_acepta_anticipo(p_negocio_id) or public.negocio_cobra_con_mercadopago(p_negocio_id);
$$;
revoke all on function public.negocio_cobra_en_linea(uuid) from public, anon, authenticated;
grant execute on function public.negocio_cobra_en_linea(uuid) to anon, authenticated, service_role;

-- Separación de dineros para reportes del SuperAdmin: ingreso de StylerNow (cuenta PLATAFORMA, Bold) vs dinero de barberías (cuenta NEGOCIO).
create or replace function public.pagos_resumen_por_cuenta(p_desde timestamptz, p_hasta timestamptz)
returns table (cuenta_cobro text, pasarela text, tipo text, pagos bigint, monto numeric, es_ingreso_stylernow boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.is_supersu(), false) then raise exception 'NO_AUTORIZADO'; end if;
  return query
  select coalesce(p.cuenta_cobro, public.beneficiario_pago(p.tipo)), p.pasarela, p.tipo::text,
         count(*), coalesce(sum(p.monto), 0), coalesce(p.cuenta_cobro, public.beneficiario_pago(p.tipo)) = 'PLATAFORMA'
    from public.pago p
   where p.estado = 'APROBADO' and p.created_at >= p_desde and p.created_at < p_hasta
   group by 1, 2, 3
   order by 1, 2, 3;
end $$;
revoke all on function public.pagos_resumen_por_cuenta(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.pagos_resumen_por_cuenta(timestamptz, timestamptz) to authenticated;

