-- ============================================================
-- Console d'administration : prise en compte des invités.
-- Seul le propriétaire du véhicule était compté ; une personne
-- invitée qui encodait des pleins ou des recharges apparaissait
-- sans véhicule et « dormante ».
--
-- Règle : les véhicules d'un compte sont les siens et ceux
-- partagés avec lui ; ses saisies sont celles de ses véhicules et
-- celles qu'il a encodées ailleurs. Rien ne change pour un
-- propriétaire. Signatures inchangées : les privilèges posés par
-- 20260821120000_console_admin.sql restent en place.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Vue d'ensemble : actifs 7 j / 30 j, invités compris.
-- ------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb
language plpgsql stable
security definer set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'users_total',    (select count(*) from auth.users),
    'vehicles_total', (select count(*) from public.vehicles),
    'fillups_total',  (select count(*) from public.fillups where not is_draft),
    'drafts_total',   (select count(*) from public.fillups where is_draft),
    'active_7d', (
      select count(*) from auth.users u
      where exists (
        select 1 from public.fillups f
        join public.vehicles v on v.id = f.vehicle_id
        where f.created_at >= now() - interval '7 days'
          and (v.user_id = u.id or f.created_by = u.id))),
    'active_30d', (
      select count(*) from auth.users u
      where exists (
        select 1 from public.fillups f
        join public.vehicles v on v.id = f.vehicle_id
        where f.created_at >= now() - interval '30 days'
          and (v.user_id = u.id or f.created_by = u.id))),
    'signed_in_30d', (
      select count(*) from auth.users
      where last_sign_in_at >= now() - interval '30 days'),
    -- generate_series + left join : les semaines sans activité
    -- doivent apparaître à zéro, pas disparaître de la courbe.
    'signups_weekly', (
      select jsonb_agg(jsonb_build_object(
               'week', to_char(w.week, 'YYYY-MM-DD'),
               'n', coalesce(t.n, 0)) order by w.week)
      from generate_series(
             date_trunc('week', now()) - interval '25 weeks',
             date_trunc('week', now()), interval '1 week') as w(week)
      left join (
        select date_trunc('week', created_at) as wk, count(*) as n
        from auth.users group by 1
      ) t on t.wk = w.week),
    'fillups_weekly', (
      select jsonb_agg(jsonb_build_object(
               'week', to_char(w.week, 'YYYY-MM-DD'),
               'n', coalesce(t.n, 0)) order by w.week)
      from generate_series(
             date_trunc('week', now()) - interval '25 weeks',
             date_trunc('week', now()), interval '1 week') as w(week)
      left join (
        select date_trunc('week', created_at) as wk, count(*) as n
        from public.fillups where not is_draft group by 1
      ) t on t.wk = w.week),
    'by_energy', coalesce((
      select jsonb_object_agg(t.energy, t.n)
      from (select energy, count(*) as n
            from public.fillups where not is_draft group by energy) t), '{}'::jsonb),
    'by_fuel', coalesce((
      select jsonb_object_agg(t.fuel, t.n)
      from (select coalesce(fuel, '—') as fuel, count(*) as n
            from public.vehicles group by 1) t), '{}'::jsonb)
  );
end;
$$;

-- ------------------------------------------------------------
-- 2) Liste : véhicules partagés et saisies de l'invité.
-- ------------------------------------------------------------
create or replace function public.admin_users(
  p_search text default null,
  p_status text default 'all',      -- all | active | dormant (plein < / > 30 j)
  p_sort   text default 'activity', -- activity | created | fillups | email
  p_dir    text default 'desc',
  p_limit  int  default 50,
  p_offset int  default 0
)
returns table (
  user_id         uuid,
  email           text,
  user_created_at timestamptz,
  last_sign_in_at timestamptz,
  banned_until    timestamptz,
  is_admin        boolean,
  vehicle_count   bigint,
  fillup_count    bigint,
  last_fillup_at  timestamptz,
  total_count     bigint
)
language plpgsql stable
security definer set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin();
  return query
  select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.banned_until,
         exists (select 1 from public.admins a where a.user_id = u.id),
         vs.vehicle_count, s.fillup_count, s.last_fillup_at,
         count(*) over () as total_count
  from auth.users u
  cross join lateral (
    select count(*) as vehicle_count
    from public.vehicles v
    where v.user_id = u.id
       or exists (select 1 from public.vehicle_shares sh
                  where sh.vehicle_id = v.id and sh.guest_id = u.id)
  ) vs
  cross join lateral (
    select count(*)          as fillup_count,
           max(f.created_at) as last_fillup_at
    from public.fillups f
    join public.vehicles v on v.id = f.vehicle_id
    where v.user_id = u.id or f.created_by = u.id
  ) s
  where (p_search is null or p_search = '' or u.email ilike '%' || p_search || '%')
    and (p_status = 'all'
         or (p_status = 'active'  and s.last_fillup_at >= now() - interval '30 days')
         or (p_status = 'dormant' and (s.last_fillup_at is null
                                       or s.last_fillup_at < now() - interval '30 days')))
  order by
    case when p_sort = 'activity' and p_dir = 'desc' then s.last_fillup_at end desc nulls last,
    case when p_sort = 'activity' and p_dir = 'asc'  then s.last_fillup_at end asc nulls first,
    case when p_sort = 'created'  and p_dir = 'desc' then u.created_at end desc,
    case when p_sort = 'created'  and p_dir = 'asc'  then u.created_at end asc,
    case when p_sort = 'fillups'  and p_dir = 'desc' then s.fillup_count end desc,
    case when p_sort = 'fillups'  and p_dir = 'asc'  then s.fillup_count end asc,
    case when p_sort = 'email'    and p_dir = 'desc' then u.email end desc,
    case when p_sort = 'email'    and p_dir = 'asc'  then u.email end asc,
    u.created_at desc
  limit least(coalesce(p_limit, 50), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- ------------------------------------------------------------
-- 3) Fiche : un véhicule partagé (shared) ne porte que les
--    saisies encodées par l'utilisateur, pas tout l'historique
--    du propriétaire.
-- ------------------------------------------------------------
create or replace function public.admin_user_detail(p_user_id uuid)
returns jsonb
language plpgsql stable
security definer set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'user', (
      select jsonb_build_object(
        'id', u.id, 'email', u.email, 'created_at', u.created_at,
        'last_sign_in_at', u.last_sign_in_at, 'banned_until', u.banned_until,
        'is_admin', exists (select 1 from public.admins a where a.user_id = u.id))
      from auth.users u where u.id = p_user_id),
    'vehicles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'name', v.name, 'plate', v.plate, 'fuel', v.fuel,
        'shared', v.user_id <> p_user_id, 'owner_email', o.email,
        'fillup_count', t.n, 'last_fillup_at', t.last_at, 'total_spent', t.spent
      ) order by v.user_id <> p_user_id, v.created_at)
      from public.vehicles v
      join auth.users o on o.id = v.user_id
      cross join lateral (
        select count(*) as n, max(f.filled_at) as last_at,
               coalesce(sum(f.total_price), 0) as spent
        from public.fillups f
        where f.vehicle_id = v.id
          and (v.user_id = p_user_id or f.created_by = p_user_id)
      ) t
      where v.user_id = p_user_id
         or exists (select 1 from public.vehicle_shares sh
                    where sh.vehicle_id = v.id and sh.guest_id = p_user_id)), '[]'::jsonb),
    'recent_fillups', coalesce((
      select jsonb_agg(t.x)
      from (
        select jsonb_build_object(
          'id', f.id, 'filled_at', f.filled_at, 'energy', f.energy,
          'liters', f.liters, 'total_price', f.total_price,
          'odometer_km', f.odometer_km, 'is_draft', f.is_draft,
          'vehicle_name', v.name) as x
        from public.fillups f
        join public.vehicles v on v.id = f.vehicle_id
        where v.user_id = p_user_id or f.created_by = p_user_id
        order by f.filled_at desc
        limit 10) t), '[]'::jsonb),
    'photo_count', (
      select count(*) from storage.objects o
      where o.bucket_id = 'pump-photos' and o.owner_id = p_user_id::text),
    'photo_bytes', (
      select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
      where o.bucket_id = 'pump-photos' and o.owner_id = p_user_id::text)
  );
end;
$$;
