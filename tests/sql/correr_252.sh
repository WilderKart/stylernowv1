#!/bin/sh
# Aplica 250 y 252 en UNA transacción con ROLLBACK sobre la base local y comprueba que no queda Mercado Pago. Requiere 229-249.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  echo "set local session_replication_role = replica; delete from public.pago where upper(replace(coalesce(pasarela,''),'_','')) = 'MERCADOPAGO'; set local session_replication_role = origin;"
  cat supabase/migrations/250_retiro_mercado_pago.sql
  sed -e '/^begin;$/d' -e '/^commit;$/d' supabase/migrations/252_eliminar_rastros_mercado_pago.sql
  cat <<'SQL'
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'trg_bloquear_mercadopago') then raise exception 'FALLO: sigue el trigger viejo'; end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_validar_pasarela_pago') then raise exception 'FALLO: falta el trigger nuevo'; end if;
  if (select pasarela from public.pais where codigo = 'CO') <> 'BOLD' then raise exception 'FALLO: CO no quedó en BOLD'; end if;
  if public._fiscal_concepto((select p from public.pago p limit 1)) is not distinct from 'X' then null; end if;
  raise notice 'OK 252';
end $$;
rollback;
SQL
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
