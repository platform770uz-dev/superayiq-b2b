-- SUPER AYIQ B2B — blogger ads (Instagram): businesses advertised by bloggers in the last 30 days go to the top.
-- Contract: docs/ADS_CONTRACT.md and docs/API.md (private). Additive change on top of 20261202000000_b2b_init.sql, which is
-- live with data: nothing is renamed or removed, existing rows keep their values (new columns get null / '[]').
-- Idempotent: safe to run again (add column if not exists, constraints and the function are dropped by name first).
-- Only b2b_* objects are changed. Access stays as in b2b_init: the function runs as security invoker and only
-- service_role may execute it.

-- ---------------------------------------------------------------- columns

-- Tashkent date of the newest blogger ad found for the business (null = none known).
alter table public.b2b_businesses add column if not exists ad_last_at date;
-- The ads, newest first, at most 10 objects (written by the import):
-- {"blogger","blogger_name","followers","url","date","kind"}, kind = paid_partnership | tag | mention | collab.
alter table public.b2b_businesses add column if not exists ads jsonb not null default '[]'::jsonb;

-- ---------------------------------------------------------------- checks

-- New source 'instagram': businesses first found through a blogger's ad (source_ref 'ig:<username>').
alter table public.b2b_businesses drop constraint if exists b2b_businesses_source_chk;
alter table public.b2b_businesses add constraint b2b_businesses_source_chk
  check (source in ('osm', 'web', 'registry', 'jobs', 'manual', 'instagram'));

alter table public.b2b_businesses drop constraint if exists b2b_businesses_ads_chk;
alter table public.b2b_businesses add constraint b2b_businesses_ads_chk check (jsonb_typeof(ads) = 'array');

-- ---------------------------------------------------------------- index

create index if not exists b2b_businesses_ad_last_idx on public.b2b_businesses (ad_last_at desc);

-- ---------------------------------------------------------------- the business list (docs/API.md §7.4, §13)
-- Same as in b2b_init plus: p_ad_days (only rows with ad_last_at >= today - p_ad_days), the columns ad_last_at and ads,
-- and the new 'priority' order: (1) status group (mijoz/rad/yopiq last), (2) advertised within 30 days first,
-- (3) inside that group ad_last_at desc, (4) score desc, fresh_at desc nulls last, id desc. Other sorts unchanged.
-- p_ad_days is the LAST parameter, so a call written for the old signature (named or positional) still works.
drop function if exists public.b2b_list_businesses(bigint, boolean, text, text[], text[], text[], integer, boolean, boolean,
  bigint, boolean, double precision, double precision, integer, boolean, text, integer, integer);
drop function if exists public.b2b_list_businesses(bigint, boolean, text, text[], text[], text[], integer, boolean, boolean,
  bigint, boolean, double precision, double precision, integer, boolean, text, integer, integer, integer);
create or replace function public.b2b_list_businesses(
  p_viewer         bigint,
  p_is_owner       boolean default false,
  p_q              text default null,
  p_categories     text[] default null,
  p_districts      text[] default null,
  p_statuses       text[] default null,
  p_fresh_days     integer default null,
  p_mine           boolean default false,
  p_free           boolean default false,
  p_assigned_to    bigint default null,
  p_has_phone      boolean default false,
  p_lat            double precision default null,
  p_lon            double precision default null,
  p_max_distance_m integer default null,
  p_geo_only       boolean default false,
  p_sort           text default 'priority',
  p_limit          integer default 30,
  p_offset         integer default 0,
  p_ad_days        integer default null
)
returns table (
  id bigint, name text, category text, subcategory text, address text, landmark text, district text,
  lat double precision, lon double precision, geo_precision text, phone text, phone2 text, instagram text,
  telegram text, website text, opening_hours text, source text, source_ref text, source_url text,
  fresh_at date, fresh_basis text, signals text[], is_chain boolean, score smallint, score_reasons jsonb,
  confidence text, evidence text, status text, assigned_to bigint, assigned_at timestamptz, added_by bigint,
  notes text, last_activity_at timestamptz, created_at timestamptz, updated_at timestamptz,
  ad_last_at date, ads jsonb,
  assigned_name text, distance_m integer, total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with args as (
    select
      nullif(btrim(translate(lower(coalesce(p_q, '')), 'ʻʼ‘’`´', repeat(chr(39), 6))), '') as q,
      nullif(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '') as q_digits,
      case when p_sort in ('priority', 'fresh', 'near', 'recent_activity') then p_sort else 'priority' end as sort,
      (timezone('Asia/Tashkent', now()))::date as today
  ),
  base as (
    select b.*,
      case when p_lat is not null and p_lon is not null and b.lat is not null and b.lon is not null then
        round(2 * 6371000 * asin(least(1, sqrt(
          power(sin(radians(b.lat - p_lat) / 2), 2)
          + cos(radians(p_lat)) * cos(radians(b.lat)) * power(sin(radians(b.lon - p_lon) / 2), 2)))))::integer
      end as dist
    from public.b2b_businesses b
    cross join args a
    where (coalesce(p_is_owner, false) or b.assigned_to is null or b.assigned_to = p_viewer)
      and (case when coalesce(cardinality(p_statuses), 0) = 0 then b.status <> 'yopiq' else b.status = any (p_statuses) end)
      and (coalesce(cardinality(p_categories), 0) = 0 or b.category = any (p_categories))
      and (coalesce(cardinality(p_districts), 0) = 0 or b.district = any (p_districts))
      and (p_fresh_days is null or b.fresh_at >= a.today - p_fresh_days)
      and (p_ad_days is null or b.ad_last_at >= a.today - p_ad_days)
      and (not coalesce(p_mine, false) or b.assigned_to = p_viewer)
      and (not coalesce(p_free, false) or b.assigned_to is null)
      and (not coalesce(p_is_owner, false) or p_assigned_to is null or b.assigned_to = p_assigned_to)
      and (not coalesce(p_has_phone, false) or nullif(btrim(b.phone), '') is not null)
      and (not coalesce(p_geo_only, false) or (b.lat is not null and b.lon is not null))
      and (a.q is null
        or strpos(translate(lower(concat_ws(' ', b.name, b.address, b.landmark, b.subcategory, b.instagram, b.telegram)),
                            'ʻʼ‘’`´', repeat(chr(39), 6)), a.q) > 0
        or (length(coalesce(a.q_digits, '')) >= 3
            and (strpos(regexp_replace(coalesce(b.phone, ''), '\D', '', 'g'), a.q_digits) > 0
              or strpos(regexp_replace(coalesce(b.phone2, ''), '\D', '', 'g'), a.q_digits) > 0)))
  ),
  filtered as (
    select * from base
    where p_max_distance_m is null or (base.dist is not null and base.dist <= p_max_distance_m)
  )
  select
    f.id, f.name, f.category, f.subcategory, f.address, f.landmark, f.district,
    f.lat, f.lon, f.geo_precision, f.phone, f.phone2, f.instagram,
    f.telegram, f.website, f.opening_hours, f.source, f.source_ref, f.source_url,
    f.fresh_at, f.fresh_basis, f.signals, f.is_chain, f.score, f.score_reasons,
    f.confidence, f.evidence, f.status, f.assigned_to, f.assigned_at, f.added_by,
    f.notes, f.last_activity_at, f.created_at, f.updated_at,
    f.ad_last_at, f.ads,
    case when f.assigned_to is null then null
         else coalesce(nullif(btrim(m.name), ''), '@' || nullif(btrim(m.username), ''), 'ID ' || f.assigned_to::text) end,
    f.dist,
    count(*) over ()
  from filtered f
  cross join args a
  left join public.b2b_managers m on m.tg_id = f.assigned_to
  order by
    case when a.sort = 'near' then f.dist end asc nulls last,
    case when a.sort = 'fresh' then f.fresh_at end desc nulls last,
    case when a.sort = 'recent_activity' then f.last_activity_at end desc nulls last,
    case when a.sort = 'priority' then (case when f.status in ('mijoz', 'rad', 'yopiq') then 1 else 0 end) end asc,
    case when a.sort = 'priority' then (case when f.ad_last_at >= a.today - 30 then 0 else 1 end) end asc,
    case when a.sort = 'priority' and f.ad_last_at >= a.today - 30 then f.ad_last_at end desc nulls last,
    f.score desc,
    case when a.sort = 'priority' then f.fresh_at end desc nulls last,
    f.id desc
  limit greatest(1, least(coalesce(p_limit, 30), 3000))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.b2b_list_businesses(bigint, boolean, text, text[], text[], text[], integer, boolean, boolean,
  bigint, boolean, double precision, double precision, integer, boolean, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.b2b_list_businesses(bigint, boolean, text, text[], text[], text[], integer, boolean, boolean,
  bigint, boolean, double precision, double precision, integer, boolean, text, integer, integer, integer) to service_role;

-- PostgREST: pick up the new signature and columns now (Supabase also reloads on DDL; harmless twice).
notify pgrst, 'reload schema';
