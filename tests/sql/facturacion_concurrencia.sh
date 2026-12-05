#!/bin/bash
# Concurrencia de la cola fiscal en la base LOCAL: dos workers a la vez nunca toman el mismo documento, y dos aprobaciones
# simultáneas del mismo cobro dejan UNA factura. Crea datos propios y los borra al terminar.
#   bash tests/sql/facturacion_concurrencia.sh
set -u
DB="docker exec -i supabase_db_stylernow psql -U postgres -d postgres -v ON_ERROR_STOP=1 -At -q"
NEG=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || python -c "import uuid;print(uuid.uuid4())")
USR=$(python -c "import uuid;print(uuid.uuid4())")
TMP=$(mktemp -d)

limpiar() {
  $DB >/dev/null <<SQL
set session_replication_role = replica;
delete from public.documento_fiscal_evento where documento_id in (select id from public.documento_fiscal where negocio_id = '$NEG');
delete from public.pago_intento where pago_id in (select id from public.pago where negocio_id = '$NEG');
delete from public.reembolso_fiscal where negocio_id = '$NEG';
delete from public.pago_revision_evento where revision_id in (select id from public.pago_revision where negocio_id = '$NEG');
do \$\$ declare t text; begin
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
            where c.table_schema = 'public' and c.column_name = 'negocio_id' and x.table_type = 'BASE TABLE' loop
    execute format('delete from public.%I where negocio_id = %L', t, '$NEG');
  end loop;
end \$\$;
delete from public.negocio where id = '$NEG';
delete from public.perfil where id = '$USR';
delete from auth.users where id = '$USR';
SQL
  rm -rf "$TMP"
}
trap limpiar EXIT

OTROS=$($DB -c "select count(*) from public.documento_fiscal")
if [ "$OTROS" != "0" ]; then echo "AVISO: hay $OTROS documentos previos en la base local; la prueba solo cuenta los suyos."; fi

$DB >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values ('$USR', 'conc-$USR@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values ('$USR', 'Concurrencia') on conflict (id) do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo) values ('$NEG', '$USR', 'Concurrencia fiscal', 'conc-${NEG:0:8}', 'Cali', 'CO');
insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, id_transaccion_pasarela, metadata)
select '$NEG', 'SUSCRIPCION', 1000 + g, 'APROBADO', 'MERCADOPAGO', 'SANDBOX', 'CONC-${NEG:0:8}-' || g, '{"concepto":"MI_MARCA"}' from generate_series(1, 20) g;
SQL

worker() { $DB -c "begin; select id from public.fiscal_tomar('matias', 'SANDBOX', 10) where negocio_id = '$NEG'; select pg_sleep(2); commit;" | grep -E '^[0-9a-f-]{36}$' > "$1"; }
worker "$TMP/a" & worker "$TMP/b" & wait
A=$(wc -l < "$TMP/a"); B=$(wc -l < "$TMP/b"); REP=$(sort "$TMP/a" "$TMP/b" | uniq -d | wc -l)
echo "worker A tomó $A, worker B tomó $B, repetidos $REP"
[ "$REP" -eq 0 ] && [ $((A + B)) -gt 0 ] || { echo "FALLA: la cola entregó el mismo documento dos veces o no entregó nada"; exit 1; }

PAGO=$($DB -c "insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, metadata) values ('$NEG','SUSCRIPCION',5000,'PENDIENTE','MERCADOPAGO','SANDBOX','{\"concepto\":\"ADS_RECARGA\",\"monto_recarga\":5000}') returning id")
aprobar() { $DB -c "begin; select public.aplicar_evento_pago('$PAGO', 'CONC-A-${NEG:0:8}', 'APROBADO', '{}'); select pg_sleep(1); commit;" >/dev/null; }
aprobar & aprobar & wait
N=$($DB -c "select count(*) from public.documento_fiscal where pago_id = '$PAGO'")
S=$($DB -c "select saldo_disponible::int from public.ads_saldo where negocio_id = '$NEG'")
echo "dos aprobaciones simultáneas: $N factura(s), saldo acreditado $S"
[ "$N" = "1" ] && [ "$S" = "5000" ] || { echo "FALLA: aprobación concurrente duplicó el efecto"; exit 1; }
# Dos registros manuales simultáneos sobre el mismo cobro de pasarela: solo uno puede quedar.
SU=$($DB -c "select id from public.perfil where es_supersu limit 1")
if [ -z "$SU" ]; then echo "FALLA: la base local no tiene SuperSU"; exit 1; fi
P2=$($DB -c "insert into public.pago (negocio_id, tipo, monto, estado, pasarela, entorno, id_transaccion_pasarela, metadata) values ('$NEG','SUSCRIPCION',9000,'APROBADO','MERCADOPAGO','SANDBOX','CONC-R-${NEG:0:8}','{\"concepto\":\"MI_MARCA\"}') returning id")
$DB >/dev/null <<SQL
select public.pago_revision_abrir('$P2', 'CONTRACARGO', 'CONC-R-${NEG:0:8}', '{"estado":"charged_back"}');
update public.pago_revision set estado = 'RESUELTO', decision = 'NOTA_CREDITO' where pago_id = '$P2';
SQL
manual() { $DB -c "begin; select set_config('request.jwt.claims', '{\"sub\":\"$SU\",\"role\":\"authenticated\"}', true); select public.fiscal_admin_confirmar_reembolso('$P2', 3000, '$1', 'prueba de concurrencia'); select pg_sleep(2); commit;" > "$TMP/$1" 2>&1; }
manual REF-UNO & manual REF-DOS & wait
R=$($DB -c "select count(*) from public.reembolso_fiscal where pago_id = '$P2' and origen = 'ADMIN'")
echo "dos reintegros manuales simultáneos: $R registrado(s)"
[ "$R" = "1" ] && grep -q YA_HAY_REINTEGRO_MANUAL "$TMP/REF-UNO" "$TMP/REF-DOS" || { cat "$TMP"/REF-*; echo "FALLA: reintegro manual duplicado"; exit 1; }
echo "OK concurrencia fiscal"
