-- 247 · Directorio de clientes: valoración real (promedio de reseñas visibles) y filtro por estado (activo/inactivo/sin visitas).
-- Reemplaza las funciones de la 232 (cambian parámetros y columnas, por eso se eliminan las firmas anteriores).
--
-- Solo agrega FUNCIONES nuevas y un índice. No cambia tablas, RLS, permisos ni la vista `vista_crm_cliente`.
-- Todas las funciones son SECURITY INVOKER: leen `vista_crm_cliente` (security_invoker=true) y `perfil` con los
-- permisos de quien llama, así que RLS sigue decidiendo qué clientes ve cada negocio. Se revoca EXECUTE a public
-- y anon (los tres roles son independientes) y solo `authenticated` puede llamarlas.
--
-- Reutiliza el modelo existente: un "cliente" es un perfil con reservas en el negocio. VIP = LTV >= umbral que
-- recibe el servidor (500.000 hoy, definido en src/lib/crm/vip.ts), igual que `listarClientesCRM`.

drop function if exists public.crm_directorio_base(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, numeric);
drop function if exists public.crm_directorio(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, integer, integer, numeric);
drop function if exists public.crm_directorio_letras(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, numeric);

-- ── Normalización ───────────────────────────────────────────────────────────────────────────────────────
-- Base: minúsculas, sin tildes ni diéresis, conserva la ñ (la «Ñ» es letra propia en el índice A–Z).
create or replace function public.crm_norm_base(t text)
returns text language sql immutable parallel safe
as $$
  select btrim(regexp_replace(
    lower(translate(coalesce(t, ''),
      'áàäâãéèëêíìïîóòöôõúùüûÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛ',
      'aaaaaeeeeiiiiooooouuuuaaaaaeeeeiiiiooooouuuu')),
    '\s+', ' ', 'g'))
$$;

-- Búsqueda: además trata ñ como n, para que «nino» encuentre «Niño».
create or replace function public.crm_norm_busqueda(t text)
returns text language sql immutable parallel safe
as $$ select translate(public.crm_norm_base(t), 'ñ', 'n') $$;

-- Índice de trigramas sobre el nombre normalizado (búsqueda aproximada rápida con miles de clientes).
create index if not exists perfil_nombre_busqueda_trgm_idx
  on public.perfil using gin (public.crm_norm_busqueda(nombre) gin_trgm_ops);

-- ── Conjunto base (todos los filtros menos la letra) ─────────────────────────────────────────────────────
create or replace function public.crm_directorio_base(
  p_negocio_id     uuid,
  p_sede_id        uuid        default null,
  p_q              text        default null,
  p_etiqueta       text        default null,
  p_solo_vip       boolean     default false,
  p_ultima_desde   timestamptz default null,
  p_ultima_hasta   timestamptz default null,
  p_visitas_min    integer     default null,
  p_visitas_max    integer     default null,
  p_contacto       text        default null,
  p_estado         text        default null,
  p_umbral_vip     numeric     default 500000
)
returns table (
  cliente_id uuid, nombre text, foto_url text, telefono text, email text,
  visitas bigint, ultima_visita timestamptz, primera_visita timestamptz, ltv numeric, valoracion numeric,
  etiquetas text[], es_vip boolean, nombre_base text, relevancia real
)
language sql stable security invoker
set search_path = public, extensions, pg_temp
as $$
  with q as (
    select
      nullif(public.crm_norm_busqueda(p_q), '')                                as qn,
      nullif(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '')             as qd
  )
  select * from (
    select
      v.cliente_id,
      v.cliente_nombre                                   as nombre,
      v.cliente_foto_url                                 as foto_url,
      v.cliente_telefono                                 as telefono,
      p.email                                            as email,
      v.visitas,
      v.ultima_visita,
      v.primera_visita,
      v.ltv,
      (select round(avg(rs.calificacion)::numeric, 1) from public.resena rs
        where rs.negocio_id = p_negocio_id and rs.cliente_id = v.cliente_id and rs.estado = 'VISIBLE') as valoracion,
      coalesce((select array_agg(e.etiqueta order by e.etiqueta)
                from public.cliente_etiqueta e
                where e.negocio_id = p_negocio_id and e.cliente_id = v.cliente_id), '{}') as etiquetas,
      (v.ltv >= coalesce(p_umbral_vip, 500000))          as es_vip,
      public.crm_norm_base(v.cliente_nombre)             as nombre_base,
      case
        when q.qn is null and q.qd is null then 0::real
        when public.crm_norm_busqueda(v.cliente_nombre) like q.qn || '%'                 then 4::real
        when public.crm_norm_busqueda(v.cliente_nombre) like '% ' || q.qn || '%'          then 3::real
        when public.crm_norm_busqueda(v.cliente_nombre) like '%' || q.qn || '%'           then 2::real
        when q.qd is not null and regexp_replace(coalesce(v.cliente_telefono, ''), '\D', '', 'g') like '%' || q.qd || '%' then 2::real
        when q.qn is not null and public.crm_norm_busqueda(p.email) like '%' || q.qn || '%' then 1.5::real
        else (word_similarity(q.qn, public.crm_norm_busqueda(v.cliente_nombre))
              + 0.3 * similarity(public.crm_norm_busqueda(v.cliente_nombre), q.qn))::real
      end as relevancia
    from public.vista_crm_cliente v
    join public.perfil p on p.id = v.cliente_id
    cross join q
    where v.negocio_id = p_negocio_id
      and (p_sede_id is null or exists (
            select 1 from public.reserva r
            where r.negocio_id = p_negocio_id and r.cliente_id = v.cliente_id and r.sede_id = p_sede_id))
      and (p_etiqueta is null or exists (
            select 1 from public.cliente_etiqueta e
            where e.negocio_id = p_negocio_id and e.cliente_id = v.cliente_id and e.etiqueta = p_etiqueta))
      and (not coalesce(p_solo_vip, false) or v.ltv >= coalesce(p_umbral_vip, 500000))
      and (p_ultima_desde is null or v.ultima_visita >= p_ultima_desde)
      and (p_ultima_hasta is null or v.ultima_visita <= p_ultima_hasta)
      and (p_visitas_min is null or v.visitas >= p_visitas_min)
      and (p_visitas_max is null or v.visitas <= p_visitas_max)
      and (p_contacto is null
           or (p_contacto = 'telefono' and coalesce(btrim(v.cliente_telefono), '') <> '')
           or (p_contacto = 'email' and coalesce(btrim(p.email), '') <> '')
           or (p_contacto = 'sin' and coalesce(btrim(v.cliente_telefono), '') = '' and coalesce(btrim(p.email), '') = ''))
      and (p_estado is null
           or (p_estado = 'activo' and v.ultima_visita >= now() - interval '90 days')
           or (p_estado = 'inactivo' and v.ultima_visita < now() - interval '90 days')
           or (p_estado = 'sin_visitas' and v.ultima_visita is null))
  ) t
  where
    -- Sin texto de búsqueda: todos. Con texto: coincidencia directa o aproximada (umbral 0.3, evita ruido).
    (select qn is null and qd is null from (select nullif(public.crm_norm_busqueda(p_q), '') qn,
                                                   nullif(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '') qd) z)
    or t.relevancia >= 0.3
$$;

-- ── Página de resultados ─────────────────────────────────────────────────────────────────────────────────
create or replace function public.crm_directorio(
  p_negocio_id     uuid,
  p_sede_id        uuid        default null,
  p_q              text        default null,
  p_letra          text        default null,
  p_etiqueta       text        default null,
  p_solo_vip       boolean     default false,
  p_ultima_desde   timestamptz default null,
  p_ultima_hasta   timestamptz default null,
  p_visitas_min    integer     default null,
  p_visitas_max    integer     default null,
  p_contacto       text        default null,
  p_estado         text        default null,
  p_orden          text        default 'nombre_asc',
  p_offset         integer     default 0,
  p_limite         integer     default 12,
  p_umbral_vip     numeric     default 500000
)
returns table (fila jsonb, total bigint)
language sql stable security invoker
set search_path = public, extensions, pg_temp
as $$
  select
    jsonb_build_object(
      'cliente_id', b.cliente_id, 'nombre', b.nombre, 'foto_url', b.foto_url, 'telefono', b.telefono,
      'email', b.email, 'visitas', b.visitas, 'ultima_visita', b.ultima_visita,
      'primera_visita', b.primera_visita, 'ltv', b.ltv, 'valoracion', b.valoracion, 'etiquetas', b.etiquetas, 'es_vip', b.es_vip),
    count(*) over ()
  from public.crm_directorio_base(p_negocio_id, p_sede_id, p_q, p_etiqueta, p_solo_vip,
                                  p_ultima_desde, p_ultima_hasta, p_visitas_min, p_visitas_max, p_contacto, p_estado, p_umbral_vip) b
  where p_letra is null or left(b.nombre_base, 1) = public.crm_norm_base(left(p_letra, 1))
  order by
    case when p_orden = 'relevancia' then b.relevancia end desc,
    case when p_orden = 'nombre_desc' then b.nombre_base end desc,
    case when p_orden = 'recientes' then b.primera_visita end desc nulls last,
    case when p_orden = 'antiguos' then b.primera_visita end asc nulls last,
    case when p_orden = 'ultima_visita' then b.ultima_visita end desc nulls last,
    case when p_orden = 'mas_visitas' then b.visitas end desc,
    b.nombre_base asc, b.cliente_id
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limite, 12), 1), 5000)
$$;

-- ── Conteo por letra (respeta los demás filtros, ignora la letra elegida) ────────────────────────────────
create or replace function public.crm_directorio_letras(
  p_negocio_id     uuid,
  p_sede_id        uuid        default null,
  p_q              text        default null,
  p_etiqueta       text        default null,
  p_solo_vip       boolean     default false,
  p_ultima_desde   timestamptz default null,
  p_ultima_hasta   timestamptz default null,
  p_visitas_min    integer     default null,
  p_visitas_max    integer     default null,
  p_contacto       text        default null,
  p_estado         text        default null,
  p_umbral_vip     numeric     default 500000
)
returns table (letra text, total bigint)
language sql stable security invoker
set search_path = public, extensions, pg_temp
as $$
  select left(b.nombre_base, 1) as letra, count(*) as total
  from public.crm_directorio_base(p_negocio_id, p_sede_id, p_q, p_etiqueta, p_solo_vip,
                                  p_ultima_desde, p_ultima_hasta, p_visitas_min, p_visitas_max, p_contacto, p_estado, p_umbral_vip) b
  group by 1
$$;

-- ── Etiquetas (segmentos) existentes con su cantidad real ────────────────────────────────────────────────
create or replace function public.crm_directorio_etiquetas(p_negocio_id uuid)
returns table (etiqueta text, total bigint)
language sql stable security invoker
set search_path = public, pg_temp
as $$
  select e.etiqueta, count(distinct e.cliente_id)
  from public.cliente_etiqueta e
  where e.negocio_id = p_negocio_id
  group by e.etiqueta
  order by e.etiqueta
$$;

-- ── Permisos: solo usuarios autenticados (public, anon y authenticated son independientes) ────────────────
revoke all on function public.crm_norm_base(text)            from public, anon, authenticated;
revoke all on function public.crm_norm_busqueda(text)        from public, anon, authenticated;
grant execute on function public.crm_norm_base(text)         to authenticated;
grant execute on function public.crm_norm_busqueda(text)     to authenticated;

revoke all on function public.crm_directorio_base(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, numeric)
  from public, anon, authenticated;
revoke all on function public.crm_directorio(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, text, integer, integer, numeric)
  from public, anon, authenticated;
revoke all on function public.crm_directorio_letras(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, numeric)
  from public, anon, authenticated;
revoke all on function public.crm_directorio_etiquetas(uuid) from public, anon, authenticated;

grant execute on function public.crm_directorio_base(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, numeric) to authenticated;
grant execute on function public.crm_directorio(uuid, uuid, text, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, text, integer, integer, numeric) to authenticated;
grant execute on function public.crm_directorio_letras(uuid, uuid, text, text, boolean, timestamptz, timestamptz, integer, integer, text, text, numeric) to authenticated;
grant execute on function public.crm_directorio_etiquetas(uuid) to authenticated;
