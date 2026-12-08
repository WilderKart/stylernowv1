-- 224 · Comprobante de pago directo validado en el servidor.
--
-- Punto 7 del programa de cierre (2026-12-08). Sin aplicar en producción.
--
-- Antes: registrar_pago_directo_reserva aceptaba cualquier ruta con el prefijo <negocio>/<reserva>/ y el hash que mandara
-- el navegador, sin comprobar que el archivo existiera ni que el hash correspondiera al archivo.
-- Ahora:
--   · La base exige que el archivo exista en el bucket privado pagos-directos y que lo haya subido el mismo cliente.
--   · El servidor de la app descarga el archivo, comprueba tamaño, tipo real (bytes mágicos) y SHA-256, y solo entonces
--     marca pago_reserva.comprobante_verificado_at con pago_directo_marcar_comprobante_srv (solo service_role).
--   · Un registro hecho llamando la RPC directamente (sin pasar por la app) queda con comprobante_verificado_at NULL y el
--     panel del negocio lo advierte.
-- Idempotente. Reversión en 224_comprobante_validado_en_servidor_REVERSION.sql.txt.

alter table public.pago_reserva add column if not exists comprobante_verificado_at timestamptz;
comment on column public.pago_reserva.comprobante_verificado_at is
  'Momento en que el servidor comprobó que el archivo existe y que su SHA-256 coincide con comprobante_hash (migración 224).';

-- 1. registrar_pago_directo_reserva: el archivo debe existir y ser del cliente
do $$
declare
  v_def text;
  v_ancla constant text := E'  v_ref := ''CITA-'' || upper(substr(replace(r.id::text, ''-'', ''''), 1, 6));';
  v_nuevo constant text := E'  -- 224: el archivo existe en el bucket privado y lo subió este mismo cliente.\n'
    || E'  if not exists (select 1 from storage.objects o where o.bucket_id = ''pagos-directos'' and o.name = p_comprobante_url\n'
    || E'                   and o.owner_id = auth.uid()::text) then\n'
    || E'    raise exception ''COMPROBANTE_NO_ENCONTRADO'';\n'
    || E'  end if;\n\n'
    || v_ancla;
begin
  v_def := replace(pg_get_functiondef('public.registrar_pago_directo_reserva(uuid,numeric,text,text)'::regprocedure), E'\r', '');
  if position('-- 224:' in v_def) > 0 then return; end if;
  if position(v_ancla in v_def) = 0 then raise exception 'ANCLA_NO_ENCONTRADA registrar_pago_directo_reserva'; end if;
  execute replace(v_def, v_ancla, v_nuevo);
end $$;

-- 2. Marca de verificación del servidor
create or replace function public.pago_directo_marcar_comprobante_srv(p_pago_id uuid, p_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_n integer;
begin
  update public.pago_reserva
     set comprobante_verificado_at = coalesce(comprobante_verificado_at, now())
   where id = p_pago_id and comprobante_hash = p_hash;
  get diagnostics v_n = row_count;
  return v_n = 1;
end $$;

revoke all on function public.pago_directo_marcar_comprobante_srv(uuid, text) from public, anon, authenticated;
grant execute on function public.pago_directo_marcar_comprobante_srv(uuid, text) to service_role;
