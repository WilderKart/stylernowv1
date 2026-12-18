-- 241 · StylerNow Facturación Electrónica como ADICIONAL independiente de $109.900/mes (SOLO LOCAL; no aplicar en producción sin aprobación)
--
-- Alcance deliberadamente pequeño: deja registrado el producto y su precio y quita la idea de que venga «incluida» en un plan.
--   · addon_precio acepta el código FACTURACION_ELECTRONICA; se carga solo Colombia: $109.900/mes (los otros países no se publican).
--   · plan_caracteristica.facturacion_dian pasa a false en todos los planes (hoy figuraba incluida en Studio, Prestige y Signature,
--     lo contrario de la decisión «no incluir obligatoriamente en ningún plan»). Ningún código la leía: no cambia ningún comportamiento.
-- NO hace (queda pendiente y necesita aprobación): contratar el adicional (negocio_addon), cobrarlo con Bold (concepto_facturable),
-- configuración tributaria por negocio, proveedor multiempresa, emisión de facturas de barberías. No se tocó Bold ni la cola fiscal 219-221.
-- Reversión: 241_facturacion_electronica_adicional_precio_REVERSION.sql.txt

alter table public.addon_precio drop constraint if exists addon_precio_addon_codigo_check;
alter table public.addon_precio add constraint addon_precio_addon_codigo_check check (addon_codigo in ('MI_MARCA', 'FACTURACION_ELECTRONICA'));

insert into public.addon_precio (addon_codigo, pais_codigo, precio_mensual)
values ('FACTURACION_ELECTRONICA', 'CO', 109900)
on conflict (addon_codigo, pais_codigo) do update set precio_mensual = excluded.precio_mensual, updated_at = now();

update public.plan_caracteristica set habilitado = false where clave = 'facturacion_dian' and habilitado;
