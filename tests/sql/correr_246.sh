#!/bin/sh
# Aplica 240-246 y las pruebas 243 + 246 en UNA transacción con ROLLBACK sobre la base local (no deja nada).
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/240_pos_capacidades_pagos_mixtos_devoluciones.sql
  cat supabase/migrations/241_facturacion_electronica_adicional_precio.sql
  cat supabase/migrations/243_facturacion_barberias_kiai.sql
  cat supabase/migrations/246_facturacion_correos_alertas_busqueda.sql
  sed '$d' tests/sql/facturacion_barberias_243.sql
  cat tests/sql/facturacion_246.sql
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
