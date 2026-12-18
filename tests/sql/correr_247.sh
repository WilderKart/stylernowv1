#!/bin/sh
# Aplica 247 y su prueba en UNA transacción con ROLLBACK sobre la base local (no deja nada). Requiere 229-246 ya aplicadas.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/247_wompi_credenciales_por_barberia.sql
  cat tests/sql/wompi_247.sql
  echo "rollback;"
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
