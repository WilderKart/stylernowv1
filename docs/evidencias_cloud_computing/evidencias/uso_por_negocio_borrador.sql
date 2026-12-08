-- BORRADOR de medición por negocio (solo lectura; NO es una migración y NO está aplicado en ningún entorno).
-- Cuenta lo que consume cada negocio sin créditos IA, WhatsApp ni cobros. security_invoker respeta RLS: cada dueño ve solo lo suyo.
create or replace view public.v_uso_por_negocio with (security_invoker = true) as
select n.id as negocio_id,
       (select count(*) from public.vinculo_staff_negocio s where s.negocio_id = n.id) as profesionales,
       (select count(*) from public.sede x where x.negocio_id = n.id) as sedes,
       (select count(*) from public.reserva r where r.negocio_id = n.id) as reservas_total,
       (select count(*) from public.reserva r where r.negocio_id = n.id and r.created_at >= date_trunc('month', now())) as reservas_mes,
       (select count(*) from public.servicio v where v.negocio_id = n.id) as servicios
from public.negocio n;
