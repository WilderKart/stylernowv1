#!/bin/sh
# Aplica 244 y 245 y la prueba 245 en UNA transacción con ROLLBACK sobre la base local (no deja nada). Requiere 243 aplicada en la base.
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  cat supabase/migrations/240_pos_capacidades_pagos_mixtos_devoluciones.sql
  cat supabase/migrations/241_facturacion_electronica_adicional_precio.sql
  cat supabase/migrations/243_facturacion_barberias_kiai.sql
  cat supabase/migrations/244_mercadopago_cobros_de_barberias.sql
  cat supabase/migrations/245_adicional_facturacion_pago_bold.sql
  cat tests/sql/adicional_fe_bold_245.sql
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
