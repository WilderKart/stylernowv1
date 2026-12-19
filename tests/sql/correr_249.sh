#!/bin/sh
# Aplica 249 y su prueba en UNA transacción con ROLLBACK sobre la base local (no deja nada). Requiere 229-248 ya aplicadas.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/249_wompi_unico_canal_cobros_cliente.sql
  cat tests/sql/wompi_249.sql
  echo "rollback;"
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
