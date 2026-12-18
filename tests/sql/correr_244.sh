#!/bin/sh
# Aplica 244 y su prueba en UNA transacción con ROLLBACK sobre la base local (no deja nada). Requiere la base local con 229 ya aplicada.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/244_mercadopago_cobros_de_barberias.sql
  cat tests/sql/mercadopago_barberias_244.sql
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
