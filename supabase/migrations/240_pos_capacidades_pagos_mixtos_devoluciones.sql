-- 240 · Caja básica vs POS completo, pagos mixtos y devoluciones (SOLO LOCAL; no aplicar en producción sin aprobación)
--
-- Qué hace:
--   1. Tres capacidades nuevas en plan_caracteristica: pos_completo, pagos_mixtos, devoluciones_pos
--      (Essential = caja básica: false; Studio/Prestige/Signature = true). Se usa el mismo mecanismo central que ya
--      gobierna membresías, My Look o reportes (plan_caracteristica), no uno paralelo.
--   2. Control en el SERVIDOR: completar_venta_pos pasa a ser un envoltorio que exige la capacidad del plan y llama
--      a la función original (renombrada _completar_venta_pos_base, sin permisos para clientes de la API).
--        · vender productos desde el POS            → pos_completo
--        · canjear puntos en el cobro                → fidelizacion (ya existía como capacidad; antes no se exigía aquí)
--        · propina                                   → siempre permitida (todos los planes)
--   3. completar_venta_pos_mixto: el cobro se parte en varios medios (efectivo + datáfono) en UNA transacción.
--      Cada componente es una fila de pago (tipo SALDO) con su medio; así cierre_caja_dia ya suma bien por medio.
--      La suma de los componentes debe ser EXACTAMENTE el saldo que calculó la base; si no, todo se revierte.
--      No toca el modelo de pagos directos de reservas (pago_reserva) ni las pasarelas.
--   4. venta_devolucion + registrar_devolucion_pos: devolución total o parcial, con motivo, usuario, referencia a la
--      reserva, importe, medio y clave de idempotencia. No borra ni edita pagos confirmados: es un registro aparte.
--      Repone el inventario de los productos devueltos (movimiento ENTRADA) y cierre_caja_dia descuenta lo devuelto.
--      NO ajusta comisiones ni emite nota crédito: las marca como pendientes (ver columnas requiere_*), porque ambas
--      cosas necesitan reglas aprobadas (comisiones) y factura asociada validada (nota crédito).
--   5. capacidades_pos(negocio): lectura para que la pantalla sepa qué mostrar (la autoridad sigue siendo el servidor).
--
-- Reversión: 240_pos_capacidades_pagos_mixtos_devoluciones_REVERSION.sql.txt

-- ═══ 1. Capacidades por plan ═══
insert into public.plan_caracteristica (plan_codigo, clave, habilitado, valor)
select p.codigo, c.clave, (p.codigo::text <> 'ESSENTIAL'), null
from public.plan p cross join (values ('pos_completo'), ('pagos_mixtos'), ('devoluciones_pos')) as c(clave)
on conflict (plan_codigo, clave) do nothing;

-- Lectura interna (sin exigir sesión): la usan las funciones de este archivo, no la API.
create or replace function public._plan_incluye(p_negocio_id uuid, p_clave text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select pc.habilitado from public.plan_caracteristica pc
    where pc.clave = p_clave
      and pc.plan_codigo = coalesce((select s.plan_codigo from public.suscripcion s where s.negocio_id = p_negocio_id),
                                    (select n.plan_codigo from public.negocio n where n.id = p_negocio_id))
  ), false);
$$;
revoke all on function public._plan_incluye(uuid, text) from public, anon, authenticated;
grant execute on function public._plan_incluye(uuid, text) to service_role;

-- ═══ 2. completar_venta_pos con control de plan en el servidor ═══
do $$
begin
  if exists (select 1 from pg_proc where oid = 'public.completar_venta_pos(uuid, jsonb, text, numeric, text, integer)'::regprocedure)
     and not exists (select 1 from pg_proc where proname = '_completar_venta_pos_base' and pronamespace = 'public'::regnamespace) then
    alter function public.completar_venta_pos(uuid, jsonb, text, numeric, text, integer) rename to _completar_venta_pos_base;
  end if;
end $$;
revoke all on function public._completar_venta_pos_base(uuid, jsonb, text, numeric, text, integer) from public, anon, authenticated;
grant execute on function public._completar_venta_pos_base(uuid, jsonb, text, numeric, text, integer) to service_role;

create or replace function public.completar_venta_pos(
  p_reserva_id uuid, p_productos jsonb default '[]'::jsonb, p_metodo_pago_saldo text default 'EFECTIVO',
  p_propina numeric default 0, p_metodo_pago_propina text default 'EFECTIVO', p_puntos_a_canjear integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_negocio uuid;
begin
  select r.negocio_id into v_negocio from public.reserva r where r.id = p_reserva_id;
  if v_negocio is not null then
    if jsonb_typeof(coalesce(p_productos, '[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(p_productos, '[]'::jsonb)) > 0
       and not public._plan_incluye(v_negocio, 'pos_completo') then
      raise exception 'PLAN_NO_INCLUYE_POS_COMPLETO';
    end if;
    if coalesce(p_puntos_a_canjear, 0) > 0 and not public._plan_incluye(v_negocio, 'fidelizacion') then
      raise exception 'PLAN_NO_INCLUYE_PUNTOS';
    end if;
  end if;
  return public._completar_venta_pos_base(p_reserva_id, p_productos, p_metodo_pago_saldo, p_propina, p_metodo_pago_propina, p_puntos_a_canjear);
end $$;
revoke all on function public.completar_venta_pos(uuid, jsonb, text, numeric, text, integer) from public, anon;
grant execute on function public.completar_venta_pos(uuid, jsonb, text, numeric, text, integer) to authenticated;

-- ═══ 3. Pagos mixtos ═══
create or replace function public.completar_venta_pos_mixto(
  p_reserva_id uuid, p_productos jsonb, p_pagos jsonb,
  p_propina numeric default 0, p_metodo_pago_propina text default 'EFECTIVO', p_puntos_a_canjear integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_negocio uuid;
  v_n int;
  v_i int;
  v_medio text;
  v_monto_txt text;
  v_medios text[] := '{}';
  v_montos numeric[] := '{}';
  v_suma numeric := 0;
  v_resultado jsonb;
  v_pago public.pago;
  v_grupo uuid := gen_random_uuid();
begin
  select r.negocio_id into v_negocio from public.reserva r where r.id = p_reserva_id;
  if v_negocio is null then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  if not public._plan_incluye(v_negocio, 'pagos_mixtos') then raise exception 'PLAN_NO_INCLUYE_PAGOS_MIXTOS'; end if;

  if jsonb_typeof(p_pagos) is distinct from 'array' then raise exception 'PAGOS_INVALIDOS'; end if;
  v_n := jsonb_array_length(p_pagos);
  if v_n < 2 or v_n > 2 then raise exception 'PAGOS_INVALIDOS'; end if;   -- hoy solo hay dos medios: efectivo y datáfono propio
  for v_i in 0 .. v_n - 1 loop
    v_medio := p_pagos -> v_i ->> 'medio';
    v_monto_txt := p_pagos -> v_i ->> 'monto';
    if v_medio is null or v_medio not in ('EFECTIVO', 'DATAFONO_PROPIO') then raise exception 'METODO_PAGO_INVALIDO'; end if;
    if v_monto_txt is null or v_monto_txt !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' or v_monto_txt::numeric <= 0 then raise exception 'MONTO_INVALIDO'; end if;
    if v_medio = any (v_medios) then raise exception 'PAGO_DUPLICADO'; end if;
    v_medios := v_medios || v_medio;
    v_montos := v_montos || v_monto_txt::numeric;
    v_suma := v_suma + v_monto_txt::numeric;
  end loop;

  -- La función original hace TODAS las validaciones y cálculos (autorización, día de la cita, stock, membresía, puntos, deuda).
  v_resultado := public._completar_venta_pos_base(p_reserva_id, p_productos, v_medios[1], p_propina, p_metodo_pago_propina, p_puntos_a_canjear);

  select * into v_pago from public.pago
   where reserva_id = p_reserva_id and tipo = 'SALDO' and estado = 'APROBADO'
   order by created_at desc limit 1;
  if not found then raise exception 'SIN_SALDO_PARA_DIVIDIR'; end if;   -- nada por cobrar: no hay qué partir (revierte todo)
  if v_pago.monto <> v_suma then raise exception 'PAGOS_NO_CUADRAN'; end if;

  update public.pago
     set monto = v_montos[1], pasarela = v_medios[1],
         metadata = metadata || jsonb_build_object('pago_mixto_id', v_grupo, 'componente', 1, 'total_saldo', v_suma)
   where id = v_pago.id;
  insert into public.pago (reserva_id, negocio_id, tipo, monto, estado, pasarela, cuenta_cobro, entorno, metadata)
  values (p_reserva_id, v_pago.negocio_id, 'SALDO', v_montos[2], 'APROBADO', v_medios[2], v_pago.cuenta_cobro, v_pago.entorno,
          jsonb_build_object('pago_mixto_id', v_grupo, 'componente', 2, 'total_saldo', v_suma));

  perform public._auditar('pago', v_pago.id, 'VENTA_PAGO_MIXTO', v_negocio, null,
    jsonb_build_object('pago_mixto_id', v_grupo, 'reserva_id', p_reserva_id, 'medios', to_jsonb(v_medios), 'montos', to_jsonb(v_montos), 'total', v_suma), null);

  return v_resultado || jsonb_build_object('pago_mixto', jsonb_build_object('id', v_grupo, 'medios', to_jsonb(v_medios), 'montos', to_jsonb(v_montos), 'total', v_suma));
end $$;
revoke all on function public.completar_venta_pos_mixto(uuid, jsonb, jsonb, numeric, text, integer) from public, anon;
grant execute on function public.completar_venta_pos_mixto(uuid, jsonb, jsonb, numeric, text, integer) to authenticated;

-- ═══ 4. Devoluciones ═══
create table if not exists public.venta_devolucion (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocio(id),
  sede_id uuid not null references public.sede(id),
  reserva_id uuid not null references public.reserva(id),
  tipo text not null check (tipo in ('TOTAL', 'PARCIAL')),
  motivo text not null check (length(btrim(motivo)) >= 5),
  monto numeric(12, 2) not null check (monto > 0),
  medio text not null check (medio in ('EFECTIVO', 'DATAFONO_PROPIO')),
  items jsonb not null default '[]'::jsonb,
  clave_idempotencia text not null check (length(clave_idempotencia) >= 8),
  actor_id uuid not null,
  requiere_ajuste_comision boolean not null default true,
  requiere_revision_nota_credito boolean not null default true,
  created_at timestamptz not null default now(),
  unique (negocio_id, clave_idempotencia)
);
create index if not exists venta_devolucion_reserva on public.venta_devolucion (reserva_id);
create index if not exists venta_devolucion_negocio_fecha on public.venta_devolucion (negocio_id, sede_id, created_at desc);

alter table public.venta_devolucion enable row level security;
drop policy if exists venta_devolucion_lectura on public.venta_devolucion;
create policy venta_devolucion_lectura on public.venta_devolucion for select to authenticated
  using (coalesce(public.is_barberia_de(negocio_id), false) or coalesce(public.is_guardian_de_sede(sede_id), false) or coalesce(public.is_supersu(), false));
revoke insert, update, delete on public.venta_devolucion from anon, authenticated;

-- Una devolución confirmada no se edita ni se borra (la corrección es otra devolución o un ajuste explícito).
create or replace function public._venta_devolucion_inmutable() returns trigger language plpgsql as $$
begin raise exception 'DEVOLUCION_INMUTABLE'; end $$;
drop trigger if exists trg_venta_devolucion_inmutable on public.venta_devolucion;
create trigger trg_venta_devolucion_inmutable before update or delete on public.venta_devolucion
  for each row execute function public._venta_devolucion_inmutable();

create or replace function public.registrar_devolucion_pos(
  p_reserva_id uuid, p_tipo text, p_monto numeric, p_medio text, p_motivo text,
  p_items jsonb default '[]'::jsonb, p_clave_idempotencia text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reserva public.reserva;
  v_previa public.venta_devolucion;
  v_cobrado numeric;
  v_devuelto numeric;
  v_item jsonb;
  v_producto uuid;
  v_cant int;
  v_vendido int;
  v_ya int;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  select * into v_reserva from public.reserva where id = p_reserva_id for update;
  if not found then raise exception 'RESERVA_NO_ENCONTRADA'; end if;
  -- Solo el dueño o el guardián de la sede: las devoluciones mueven dinero.
  if not (coalesce(public.is_barberia_de(v_reserva.negocio_id), false) or coalesce(public.is_guardian_de_sede(v_reserva.sede_id), false)) then
    raise exception 'NO_AUTORIZADO';
  end if;
  if not public._plan_incluye(v_reserva.negocio_id, 'devoluciones_pos') then raise exception 'PLAN_NO_INCLUYE_DEVOLUCIONES'; end if;
  if p_clave_idempotencia is null or length(p_clave_idempotencia) < 8 then raise exception 'CLAVE_IDEMPOTENCIA_REQUERIDA'; end if;
  if p_tipo not in ('TOTAL', 'PARCIAL') then raise exception 'TIPO_DEVOLUCION_INVALIDO'; end if;
  if p_medio not in ('EFECTIVO', 'DATAFONO_PROPIO') then raise exception 'METODO_PAGO_INVALIDO'; end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then raise exception 'MOTIVO_REQUERIDO'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'MONTO_INVALIDO'; end if;

  -- Reintento con la misma clave: devuelve el mismo resultado y no crea nada nuevo.
  select * into v_previa from public.venta_devolucion where negocio_id = v_reserva.negocio_id and clave_idempotencia = p_clave_idempotencia;
  if found then
    return jsonb_build_object('id', v_previa.id, 'monto', v_previa.monto, 'repetida', true);
  end if;

  if v_reserva.estado <> 'COMPLETADA' then raise exception 'RESERVA_NO_COMPLETADA'; end if;

  select coalesce(sum(monto), 0) into v_cobrado from public.pago where reserva_id = p_reserva_id and tipo = 'SALDO' and estado = 'APROBADO';
  select coalesce(sum(monto), 0) into v_devuelto from public.venta_devolucion where reserva_id = p_reserva_id;
  if p_monto > v_cobrado - v_devuelto then raise exception 'DEVOLUCION_EXCEDE_COBRADO'; end if;
  if p_tipo = 'TOTAL' and p_monto <> v_cobrado - v_devuelto then raise exception 'MONTO_TOTAL_NO_COINCIDE'; end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then raise exception 'ITEMS_INVALIDOS'; end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (v_item ->> 'producto_id') is null or (v_item ->> 'cantidad') is null or (v_item ->> 'cantidad') !~ '^[0-9]{1,5}$' or (v_item ->> 'cantidad')::int <= 0 then
      raise exception 'ITEMS_INVALIDOS';
    end if;
    v_producto := (v_item ->> 'producto_id')::uuid;
    v_cant := (v_item ->> 'cantidad')::int;
    select coalesce(sum(cantidad), 0) into v_vendido from public.venta_producto where reserva_id = p_reserva_id and producto_id = v_producto;
    select coalesce(sum((i ->> 'cantidad')::int), 0) into v_ya
      from public.venta_devolucion d, jsonb_array_elements(d.items) i
      where d.reserva_id = p_reserva_id and (i ->> 'producto_id')::uuid = v_producto;
    if v_cant > v_vendido - v_ya then raise exception 'CANTIDAD_DEVUELTA_EXCEDE'; end if;

    insert into public.producto_stock (negocio_id, producto_id, sede_id, stock_actual, stock_minimo)
    values (v_reserva.negocio_id, v_producto, v_reserva.sede_id, 0, 0) on conflict (producto_id, sede_id) do nothing;
    update public.producto_stock set stock_actual = stock_actual + v_cant where producto_id = v_producto and sede_id = v_reserva.sede_id;
    insert into public.movimiento_inventario (negocio_id, sede_id, producto_id, tipo, cantidad, motivo, referencia_reserva_id, actor_id)
    values (v_reserva.negocio_id, v_reserva.sede_id, v_producto, 'ENTRADA', v_cant, 'Devolución POS', p_reserva_id, auth.uid());
  end loop;

  insert into public.venta_devolucion (negocio_id, sede_id, reserva_id, tipo, motivo, monto, medio, items, clave_idempotencia, actor_id)
  values (v_reserva.negocio_id, v_reserva.sede_id, p_reserva_id, p_tipo, btrim(p_motivo), p_monto, p_medio, coalesce(p_items, '[]'::jsonb), p_clave_idempotencia, auth.uid())
  returning id into v_id;

  perform public._auditar('reserva', p_reserva_id, 'VENTA_DEVOLUCION', v_reserva.negocio_id, null,
    jsonb_build_object('devolucion_id', v_id, 'tipo', p_tipo, 'monto', p_monto, 'medio', p_medio, 'items', coalesce(p_items, '[]'::jsonb)), btrim(p_motivo));

  return jsonb_build_object('id', v_id, 'monto', p_monto, 'repetida', false, 'pendiente_ajuste_comision', true, 'pendiente_revision_nota_credito', true);
end $$;
revoke all on function public.registrar_devolucion_pos(uuid, text, numeric, text, text, jsonb, text) from public, anon;
grant execute on function public.registrar_devolucion_pos(uuid, text, numeric, text, text, jsonb, text) to authenticated;

-- ═══ 5. Cierre de caja: descuenta lo devuelto del día ═══
create or replace function public.cierre_caja_dia(p_negocio_id uuid, p_sede_id uuid default null, p_fecha date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_autorizado boolean;
  v_fecha date := coalesce(p_fecha, (now() at time zone 'America/Bogota')::date);
  v_inicio timestamptz; v_fin timestamptz;
  v_efectivo numeric; v_digital numeric; v_total numeric; v_egresos numeric; v_lista jsonb;
  v_dev_efectivo numeric; v_dev_digital numeric;
begin
  if p_sede_id is not null then
    v_autorizado := coalesce(public.is_barberia_de(p_negocio_id), false)
      or (coalesce(public.is_guardian_de_sede(p_sede_id), false)
          and exists (select 1 from public.sede s where s.id = p_sede_id and s.negocio_id = p_negocio_id));
  else
    v_autorizado := coalesce(public.is_barberia_de(p_negocio_id), false);
  end if;
  if not v_autorizado then raise exception 'NO_AUTORIZADO'; end if;

  v_inicio := v_fecha::timestamp at time zone 'America/Bogota';
  v_fin := (v_fecha + 1)::timestamp at time zone 'America/Bogota';

  select coalesce(sum(p.monto) filter (where p.pasarela = 'EFECTIVO'), 0),
         coalesce(sum(p.monto) filter (where p.pasarela <> 'EFECTIVO'), 0)
    into v_efectivo, v_digital
  from public.pago p join public.reserva r on r.id = p.reserva_id
  where p.negocio_id = p_negocio_id and p.estado = 'APROBADO' and p.tipo in ('SALDO', 'PROPINA', 'SENA')
    and p.created_at >= v_inicio and p.created_at < v_fin and (p_sede_id is null or r.sede_id = p_sede_id);

  select coalesce(sum(d.monto) filter (where d.medio = 'EFECTIVO'), 0),
         coalesce(sum(d.monto) filter (where d.medio <> 'EFECTIVO'), 0)
    into v_dev_efectivo, v_dev_digital
  from public.venta_devolucion d
  where d.negocio_id = p_negocio_id and d.created_at >= v_inicio and d.created_at < v_fin and (p_sede_id is null or d.sede_id = p_sede_id);

  v_efectivo := v_efectivo - v_dev_efectivo;
  v_digital := v_digital - v_dev_digital;
  v_total := v_efectivo + v_digital;

  select coalesce(sum(e.monto) filter (where not e.anulado), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'monto', e.monto, 'concepto', e.concepto, 'categoria', e.categoria,
                  'anulado', e.anulado, 'anulado_motivo', e.anulado_motivo, 'hora', e.created_at) order by e.created_at), '[]'::jsonb)
    into v_egresos, v_lista
  from public.egreso_caja e
  where e.negocio_id = p_negocio_id and e.fecha = v_fecha and (p_sede_id is null or e.sede_id = p_sede_id);

  return jsonb_build_object('fecha', v_fecha, 'efectivo', v_efectivo, 'digital', v_digital, 'total', v_total,
                            'devoluciones', v_dev_efectivo + v_dev_digital,
                            'egresos', v_egresos, 'efectivo_esperado', v_efectivo - v_egresos, 'egresos_lista', v_lista);
end $$;

-- ═══ 6. Lectura de capacidades para la pantalla ═══
create or replace function public.capacidades_pos(p_negocio_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.tiene_acceso_interno(p_negocio_id), false) then raise exception 'NO_AUTORIZADO'; end if;
  return jsonb_build_object(
    'pos_completo', public._plan_incluye(p_negocio_id, 'pos_completo'),
    'pagos_mixtos', public._plan_incluye(p_negocio_id, 'pagos_mixtos'),
    'devoluciones', public._plan_incluye(p_negocio_id, 'devoluciones_pos'),
    'puntos', public._plan_incluye(p_negocio_id, 'fidelizacion'),
    'gift_cards', public._plan_incluye(p_negocio_id, 'gift_cards'),
    'propina', true);
end $$;
revoke all on function public.capacidades_pos(uuid) from public, anon;
grant execute on function public.capacidades_pos(uuid) to authenticated;
