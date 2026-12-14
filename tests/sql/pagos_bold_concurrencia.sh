#!/usr/bin/env bash
# Concurrencia real (varias sesiones) de los cobros de Bold. Usa una base DESECHABLE con 228 aplicada; confirma datos.
#   BASE=bold_conc CONTENEDOR=supabase_db_sn-fase0 bash tests/sql/pagos_bold_concurrencia.sh
set -u
C="${CONTENEDOR:-supabase_db_sn-fase0}"; DB="${BASE:-bold_conc}"
psql_() { docker exec -i "$C" psql -U postgres -d "$DB" -v ON_ERROR_STOP=0 -qAt "$@"; }
falla=0
ok() { if [ "$1" = "1" ]; then echo "OK   $2"; else echo "FALLA $2"; falla=1; fi; }

D=aaaaaaaa-0000-4000-8000-000000000001; N=bbbbbbbb-0000-4000-8000-000000000001
psql_ <<SQL >/dev/null
grant select, insert, update, delete on all tables in schema public to service_role;
update public.plan_precio set precio_mensual = 139900, es_desde = false where plan_codigo = 'STUDIO' and pais_codigo = 'CO';
insert into auth.users (id, email, aud, role) values ('$D', 'conc-bold@t.l', 'authenticated', 'authenticated') on conflict do nothing;
insert into public.perfil (id, nombre) values ('$D', 'Conc') on conflict do nothing;
insert into public.negocio (id, owner_user_id, nombre, slug, ciudad, pais_codigo) values ('$N', '$D', 'Conc Bold', 'conc-bold-1', 'Cali', 'CO') on conflict do nothing;
insert into public.suscripcion (negocio_id, plan_codigo, estado, pais_codigo, fecha_proximo_cobro)
  select '$N', 'ESSENTIAL', 'TRIAL', 'CO', now() + interval '1 day' where not exists (select 1 from public.suscripcion where negocio_id = '$N');
update public.suscripcion set estado = 'TRIAL', plan_codigo = 'ESSENTIAL', ciclo = 'MENSUAL', prueba_inicio = now(), prueba_fin = now() + interval '1 day' where negocio_id = '$N';
update public.negocio set estado = 'ACTIVO', plan_codigo = 'ESSENTIAL' where id = '$N';
SQL

# 1 · dos clics simultáneos: un solo cobro
for i in 1 2 3 4; do
  psql_ -c "select set_config('request.jwt.claims', '{\"sub\":\"$D\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', '$D', false); set role authenticated; select id from public.bold_solicitar_pago_plan('$N', 'STUDIO', 'MENSUAL');" >/dev/null 2>&1 &
done; wait
n=$(psql_ -c "select count(*) from public.pago where negocio_id = '$N' and pasarela = 'BOLD' and estado = 'PENDIENTE'")
ok "$([ "$n" = "1" ] && echo 1 || echo 0)" "1 · cuatro solicitudes simultáneas crean un solo cobro pendiente (hay $n)"
P=$(psql_ -c "select id from public.pago where negocio_id = '$N' and pasarela = 'BOLD' and estado = 'PENDIENTE' limit 1")

# 2 · dos enlaces simultáneos para el mismo cobro: solo uno se registra
for i in 1 2 3; do
  psql_ -c "select 1 from public.bold_registrar_enlace('$P', 'LNK_CONC000$i', 'https://checkout.bold.co/payment/LNK_CONC000$i', 'SNCONC$i', true, 'ACTIVE', null)" >/dev/null 2>&1 &
done; wait
n=$(psql_ -c "select count(*) from public.pago_bold where pago_id = '$P'")
ok "$([ "$n" = "1" ] && echo 1 || echo 0)" "2 · tres registros simultáneos de enlace dejan uno solo (hay $n)"

# 3 · el mismo aprobado, simultáneo y repetido: una sola renovación
for i in 1 2 3 4 5 6; do
  psql_ -c "select public.bold_aplicar_evento('$P', 'CONC-TX-1', 'APROBADO', '{\"transaction_amount\":139900,\"live_mode\":false}'::jsonb)" >/dev/null 2>&1 &
done; wait
r=$(psql_ -c "select (select count(*) from public.evento_auditoria where negocio_id = '$N' and accion = 'PLAN_PAGADO'), (select estado::text from public.pago where id = '$P'), (select count(*) from public.pago_intento where pago_id = '$P' and id_transaccion = 'CONC-TX-1')")
ok "$([ "$r" = "1|APROBADO|1" ] && echo 1 || echo 0)" "3 · seis aprobaciones simultáneas del mismo id: una renovación, un intento ($r)"
f1=$(psql_ -c "select fecha_proximo_cobro from public.suscripcion where negocio_id = '$N'")

# 4 · segundo cobro aprobado con OTRO id de transacción, simultáneo: no renueva otra vez
for i in 1 2 3 4; do
  psql_ -c "select public.bold_aplicar_evento('$P', 'CONC-TX-$((i+1))', 'APROBADO', '{\"transaction_amount\":139900,\"live_mode\":false}'::jsonb)" >/dev/null 2>&1 &
done; wait
r=$(psql_ -c "select (select count(*) from public.evento_auditoria where negocio_id = '$N' and accion = 'PLAN_PAGADO'), (select fecha_proximo_cobro from public.suscripcion where negocio_id = '$N')")
ok "$([ "$r" = "1|$f1" ] && echo 1 || echo 0)" "4 · cuatro cobros aprobados con ids distintos no renuevan de nuevo (renovaciones|próximo cobro: $r)"
n=$(psql_ -c "select count(*) from public.pago_revision where pago_id = '$P' and tipo = 'DOBLE_COBRO'")
ok "$([ "$n" -ge 1 ] && echo 1 || echo 0)" "4 · los cobros duplicados quedan en revisión para decisión humana ($n casos)"

# 5 · rechazo tardío concurrente con aprobación no degrada
for i in 1 2 3; do
  psql_ -c "select public.bold_aplicar_evento('$P', 'CONC-TX-1', 'RECHAZADO', '{}'::jsonb)" >/dev/null 2>&1 &
done; wait
ok "$([ "$(psql_ -c "select estado::text from public.pago where id = '$P'")" = "APROBADO" ] && echo 1 || echo 0)" "5 · rechazos tardíos concurrentes no degradan un cobro aprobado"
exit $falla
