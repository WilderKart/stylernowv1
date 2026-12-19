#!/bin/sh
# Aplica 249 + su fixture + 253 y su prueba en UNA transacción con ROLLBACK sobre la base local. Requiere 229-248 (y la 250 SIN aplicar, por el fixture de 249).
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/249_wompi_unico_canal_cobros_cliente.sql
  cat tests/sql/wompi_249.sql
  cat supabase/migrations/253_wompi_pago_total_del_servicio.sql
  cat tests/sql/wompi_253.sql
  echo "rollback;"
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
