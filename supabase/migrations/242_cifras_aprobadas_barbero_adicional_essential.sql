-- 242 · Cifras aprobadas por el propietario el 18-dic-2026 (SOLO LOCAL; no aplicar en producción sin aprobación)
--   · Essential incluye 2 barberos (antes 1).
--   · Barbero adicional $14.900/mes en todos los planes (antes $20.000/$15.000 en `plan` y $51.900 en `adicional_precio_plan`).
-- No toca: sedes, precios de planes, sede adicional, máximo de profesionales por plan (no aprobados).
-- Reversión: 242_cifras_aprobadas_barbero_adicional_essential_REVERSION.sql.txt
update public.plan set staff_incluido = 2, staff_tope_absoluto = 2 where codigo = 'ESSENTIAL';
update public.plan set staff_addon_precio = 14900 where codigo in ('ESSENTIAL', 'STUDIO', 'PRESTIGE', 'SIGNATURE');
update public.adicional_precio_plan set precio_mensual = 14900, updated_at = now() where pais_codigo = 'CO' and plan_codigo in ('ESSENTIAL', 'STUDIO', 'PRESTIGE', 'SIGNATURE');
