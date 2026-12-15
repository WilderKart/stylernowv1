#!/usr/bin/env bash
# Dos usuarios confirman el MISMO pago a la vez (migración 231). Debe quedar UN solo pago verificado, UNA auditoría y UNA
# notificación; la segunda llamada espera el bloqueo de fila y termina sin duplicar nada. Solo contra la BD LOCAL de pruebas.
#   bash tests/sql/concurrencia_231.sh            (contenedor por defecto: supabase_db_sn-bold)
set -uo pipefail
C="${DB_CONTAINER:-supabase_db_sn-bold}"
cd "$(dirname "$0")/../.."
T="${TMPDIR:-/tmp}"
psqlc() { docker exec -i "$C" psql -U postgres -v ON_ERROR_STOP=1 -q -t -A "$@"; }
NEG=b2320000-0000-4000-8000-00000000000a

# La preparación toca la configuración GLOBAL (transición de Staff, exigir info): se guarda y se restaura al terminar para no
# contaminar otras pruebas SQL locales.
CFG=$(psqlc -c "select exigir_info_pago_directo || '|' || staff_transicion_inicio || '|' || coalesce(staff_transicion_fin::text, '') from public.configuracion_plataforma")
restaurar_cfg() {
  IFS='|' read -r X I F <<< "$CFG"
  psqlc -c "update public.configuracion_plataforma set exigir_info_pago_directo = $X, staff_transicion_inicio = '$I', staff_transicion_fin = nullif('$F', '')::timestamptz" >/dev/null 2>&1 || true
}
trap restaurar_cfg EXIT

AYUDAS="create temp table t_r (n text, ok boolean, detalle text); grant all on t_r to authenticated, anon;
create or replace function pg_temp.como(p_uid text) returns void language sql as \$f\$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', p_uid, true); \$f\$;
grant execute on function pg_temp.como(text) to authenticated;
create or replace function pg_temp.subir_comprobante(p_ruta text) returns void language sql security definer set search_path = pg_catalog as \$f\$
  insert into storage.objects (bucket_id, name, owner_id) values ('pagos-directos', p_ruta, current_setting('request.jwt.claims', true)::json ->> 'sub') on conflict do nothing; \$f\$;
grant execute on function pg_temp.subir_comprobante(text) to authenticated;"

# Las reservas de ejecuciones anteriores se quedan (tienen evidencia inmutable que impide borrarlas): cada ejecución usa otro horario al azar.

# 1) Fixture comprometido (solo si no existe): la preparación de pagos_directos_231.sql con otro prefijo de ids.
if [ "$(psqlc -c "select count(*) from public.negocio where slug = 'n1-232-test'")" = 0 ]; then
  ini=$(grep -n '^begin;' tests/sql/pagos_directos_231.sql | head -1 | cut -d: -f1)
  fin=$(grep -n '^create temp table t_r' tests/sql/pagos_directos_231.sql | head -1 | cut -d: -f1)
  sed -n "${ini},$((fin-1))p" tests/sql/pagos_directos_231.sql | sed 's/2310000/2320000/g; s/231@t.l/232@t.l/g; s/-231-test/-232-test/g; s/P231/P232/g' > "$T/fix232.sql"
  { cat "$T/fix232.sql"; echo "$AYUDAS"; cat <<'SQL'
set local role authenticated;
reset role;
update public.configuracion_plataforma set exigir_info_pago_directo = true;
commit;
SQL
  } | psqlc >/dev/null || { echo "FALLA preparando el fixture"; exit 1; }
fi

# 2) Reserva + pago reportado.
preparar() { { echo "begin;"; echo "$AYUDAS"; cat <<'SQL'
update public.configuracion_plataforma set staff_transicion_inicio = now() - interval '1 day', staff_transicion_fin = now() + interval '1 year', exigir_info_pago_directo = true;
-- Cliente nuevo en cada ejecución: quien ya reservó antes puede quedar sin anticipo y la cita nacería confirmada.
insert into auth.users (id, email, aud, role) values ('__CLIENTE__', '__CLIENTE__@t.l', 'authenticated', 'authenticated');
insert into public.perfil (id, nombre) values ('__CLIENTE__', 'Cliente conc') on conflict (id) do nothing;
set local role authenticated;
select pg_temp.como('a2320000-0000-4000-8000-000000000001');
select public.vinculo_fijar_permiso_pagos('d2320000-0000-4000-8000-000000000003', true);
select public.vinculo_fijar_permiso_pagos('d2320000-0000-4000-8000-000000000002', true);
reset role;
set local role authenticated;
select pg_temp.como('__CLIENTE__');
do $$
declare r public.reserva; v_ruta text; v_pago uuid;
begin
  r := public.crear_reserva_autorizada('c2320000-0000-4000-8000-00000000000a', array['e2320000-0000-4000-8000-000000000001']::uuid[],
         ((current_date + 2 + floor(random() * 6)::int)::text || ' ' || (8 + floor(random() * 11)::int)::text || ':00:00-05')::timestamptz, 'a2320000-0000-4000-8000-000000000003', 'p232-conc', true);
  perform public.aceptar_politica_reserva(r.id);
  perform public.aceptar_informacion_pago_directo(r.id);
  v_ruta := r.negocio_id::text || '/' || r.id::text || '/comprobante.pdf';
  perform pg_temp.subir_comprobante(v_ruta);
  v_pago := public.registrar_pago_directo_reserva(r.id, 'ANTICIPO', null, v_ruta, md5(random()::text) || md5(random()::text), 'f2320000-0000-4000-8000-000000000001');
  perform set_config('app.pago232', v_pago::text, true);
  perform set_config('app.reserva232', r.id::text, true);
end $$;
reset role;
select 'PAGO=' || current_setting('app.pago232') || ' RESERVA=' || current_setting('app.reserva232');
commit;
SQL
} | sed "s/__CLIENTE__/$(cat /proc/sys/kernel/random/uuid 2>/dev/null || node -e 'console.log(require("crypto").randomUUID())')/g" | psqlc | grep '^PAGO='; }
# El horario es al azar: si justo está ocupado o fuera de agenda se reintenta con otro.
SALIDA=""; for _ in 1 2 3 4 5 6; do SALIDA=$(preparar 2>/dev/null) && [ -n "$SALIDA" ] && break; done
[ -n "$SALIDA" ] || { echo "FALLA creando la reserva y el pago"; exit 1; }
PAGO=$(echo "$SALIDA" | sed 's/PAGO=\([^ ]*\).*/\1/'); RESERVA=$(echo "$SALIDA" | sed 's/.*RESERVA=//')

confirmar() { # $1 = usuario, $2 = segundos que conserva el bloqueo
  psqlc >/dev/null <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '$1', 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', '$1', true);
select public.verificar_pago_reserva('$PAGO');
select pg_sleep($2);
commit;
SQL
}
# A (administrador) toma el bloqueo y lo conserva 2 s; B (guardian de la sede) llega a los 0,5 s y debe esperar.
confirmar a2320000-0000-4000-8000-000000000002 2 & PA=$!
sleep 0.5
confirmar a2320000-0000-4000-8000-000000000003 0 & PB=$!
wait $PA; EA=$?; wait $PB; EB=$?

VERIF=$(psqlc -c "select count(*) from public.pago_reserva where id='$PAGO' and estado='VERIFICADO'")
CONF=$(psqlc -c "select count(*) from public.reserva where id='$RESERVA' and estado='CONFIRMADA'")
AUD=$(psqlc -c "select count(*) from public.evento_auditoria where entidad_id='$PAGO' and accion='PAGO_DIRECTO_VERIFICADO'")
NOT=$(psqlc -c "select count(*) from public.notificacion_usuario where reserva_id='$RESERVA' and dedupe_key like 'pago_verificado:%'")
echo "salidas A=$EA B=$EB · verificados=$VERIF confirmada=$CONF auditorías=$AUD notificaciones=$NOT"
FALLO=0
{ [ "$EA" = 0 ] && [ "$EB" = 0 ]; } || { echo "FALLA: una sesión terminó con error"; FALLO=1; }
[ "$VERIF" = 1 ] || { echo "FALLA: pagos verificados != 1"; FALLO=1; }
[ "$CONF" = 1 ] || { echo "FALLA: la reserva no quedó confirmada"; FALLO=1; }
[ "$AUD" = 1 ] || { echo "FALLA: la confirmación se auditó $AUD veces (debe ser 1)"; FALLO=1; }
[ "$NOT" = 1 ] || { echo "FALLA: notificación duplicada"; FALLO=1; }
[ "$FALLO" = 0 ] && echo "OK: dos confirmaciones simultáneas dejan un solo pago verificado"
# Se revocan los permisos concedidos (otras pruebas SQL locales asumen «todo apagado»).
psqlc >/dev/null <<'SQL'
begin;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', 'a2320000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', 'a2320000-0000-4000-8000-000000000001', true);
select public.vinculo_fijar_permiso_pagos('d2320000-0000-4000-8000-000000000003', false);
select public.vinculo_fijar_permiso_pagos('d2320000-0000-4000-8000-000000000002', false);
commit;
SQL
exit $FALLO
