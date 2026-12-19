#!/bin/sh
# 249 + fixture + 253 + 254 y su prueba en UNA transacción con ROLLBACK sobre la base local (la 250 SIN aplicar, por el fixture de 249).
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/249_wompi_unico_canal_cobros_cliente.sql
  cat tests/sql/wompi_249.sql
  cat supabase/migrations/253_wompi_pago_total_del_servicio.sql
  cat supabase/migrations/254_devoluciones_gestionadas_por_barberia.sql
  cat tests/sql/devoluciones_254.sql
  echo "rollback;"
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
