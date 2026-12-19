#!/bin/sh
# Aplica 251 en UNA transacción con ROLLBACK sobre la base local. Si la local no tiene TERMINOS 5, crea una copia temporal de la 4 (se revierte).
cd "$(dirname "$0")/../.." || exit 1
{
  echo "begin;"
  echo "insert into public.texto_legal (tipo, version, contenido, cambio_material) select 'TERMINOS', 5, contenido, true from public.texto_legal where tipo='TERMINOS' and version=4 and not exists (select 1 from public.texto_legal where tipo='TERMINOS' and version=5);"
  sed -e '/^begin;$/d' -e '/^commit;$/d' supabase/migrations/251_publicar_terminos_v6_politica_v4.sql
  cat <<'SQL'
do $$ declare v record; begin
  for v in select tipo, version, length(contenido) l, contenido ~ 'Mercado Pago' mp, contenido ~ 'Wompi' w, cambio_material cm, estado_juridico ej from public.texto_legal where (tipo='TERMINOS' and version=6) or (tipo='POLITICA_DATOS' and version=4) loop
    raise notice '% v% len=% mp=% wompi=% material=% %', v.tipo, v.version, v.l, v.mp, v.w, v.cm, v.ej;
    if v.mp or not v.w or not v.cm then raise exception 'FALLO 251'; end if;
  end loop;
end $$;
rollback;
SQL
} | docker exec -i "${DB_CONTAINER:-supabase_db_sn-bold}" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
