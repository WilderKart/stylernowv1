#!/bin/sh
# Aplica 250 y su prueba en UNA transacción con ROLLBACK sobre la base local (no deja nada). Requiere 229-249 ya aplicadas.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/250_retiro_mercado_pago.sql
  cat tests/sql/retiro_mp_250.sql
  echo "rollback;"
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
