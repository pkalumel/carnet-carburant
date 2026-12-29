-- ============================================================
-- Carbuvolt — schéma de base de données Supabase
-- À exécuter une seule fois dans : Dashboard > SQL Editor > New query
-- (installation neuve uniquement ; une base existante se met à jour
-- avec les fichiers de supabase/migrations/, dans l'ordre des dates)
-- Toute nouvelle migration doit aussi être reportée ici.
-- ============================================================

-- Véhicules : chaque véhicule appartient à un utilisateur
create table public.vehicles (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name           text not null,
  plate          text,
  fuel           text,                             -- Essence, Diesel, E85, GPL, Hybride rechargeable, Électrique…
  home_kwh_price numeric(6,4) check (home_kwh_price is null or home_kwh_price > 0),
  battery_kwh    numeric(6,2) check (battery_kwh is null or battery_kwh > 0),
  created_at     timestamptz not null default now()
);

-- Pleins de carburant et recharges électriques.
-- energy = 'electric' : liters contient les kWh et price_per_liter
-- devient de fait un prix au kWh.
-- Recharge domestique estimée par % : les kWh estimés sont matérialisés
-- dans liters et le coût estimé dans total_price (jamais envoyer
-- price_per_liter, colonne générée) ; liters_estimated = true.
create table public.fillups (
  id                 uuid primary key default gen_random_uuid(),
  vehicle_id         uuid not null references public.vehicles(id) on delete cascade,
  filled_at          timestamptz not null default now(),
  energy             text not null default 'fuel' check (energy in ('fuel', 'electric')),
  odometer_km        integer check (odometer_km > 0),
  liters             numeric(7,2) check (liters > 0),
  total_price        numeric(8,2) check (total_price >= 0),
  price_per_liter    numeric(6,3) generated always as
                       (case when liters > 0 then round(total_price / liters, 3) end) stored,
  is_full            boolean not null default true,   -- plein complet (à ras bord) ou partiel
  is_draft           boolean not null default false,  -- capture rapide à compléter plus tard
  battery_before_pct smallint check (battery_before_pct is null or battery_before_pct between 0 and 100),
  battery_after_pct  smallint check (battery_after_pct is null or battery_after_pct between 0 and 100),
  liters_estimated   boolean not null default false,  -- kWh estimés depuis les % de batterie
  missed_before      boolean not null default false,  -- une saisie de la même énergie manque avant celle-ci
  photo_path         text,                            -- chemin dans le bucket pump-photos
  notes              text,
  lat                double precision check (lat is null or (lat between -90 and 90)),
  lng                double precision check (lng is null or (lng between -180 and 180)),
  place              text,
  created_by         uuid default auth.uid(),
  created_by_email   text,
  created_at         timestamptz not null default now()
);

create index fillups_vehicle_date on public.fillups (vehicle_id, filled_at desc);
create index fillups_created_at_idx on public.fillups (created_at);
create index fillups_photo_path_idx on public.fillups (photo_path)
  where photo_path is not null;
create index vehicles_user_idx on public.vehicles (user_id);

-- ------------------------------------------------------------
-- Autres dépenses d'un véhicule : entretien, pneus, assurance…
-- spread_months : nombre de mois couverts à partir de spent_on (une
-- assurance annuelle = 12). Le paiement reste entier dans l'historique ;
-- seul le coût de la voiture l'étale. null = dépense ponctuelle.
-- ------------------------------------------------------------
create table public.expenses (
  id               uuid primary key default gen_random_uuid(),
  vehicle_id       uuid not null references public.vehicles(id) on delete cascade,
  spent_on         date not null default current_date,
  category         text not null check (category in
                     ('maintenance', 'tires', 'repair', 'insurance', 'tax', 'inspection', 'parking', 'other')),
  amount           numeric(8,2) not null check (amount > 0),
  spread_months    smallint check (spread_months between 2 and 120),
  odometer_km      integer check (odometer_km > 0),
  notes            text,
  photo_path       text,                            -- facture, dans le bucket pump-photos
  created_by       uuid default auth.uid(),
  created_by_email text,
  created_at       timestamptz not null default now()
);

create index expenses_vehicle_date on public.expenses (vehicle_id, spent_on desc);
create index expenses_photo_path_idx on public.expenses (photo_path)
  where photo_path is not null;

-- ------------------------------------------------------------
-- Prix d'achat et revente estimée, réservés au propriétaire : une
-- table à part, car un invité lit toute la ligne de vehicles.
-- La perte de valeur se répartit par jour entre l'achat et la revente.
-- ------------------------------------------------------------
create table public.vehicle_purchases (
  vehicle_id   uuid primary key references public.vehicles(id) on delete cascade,
  price        numeric(9,2) not null check (price > 0),
  bought_on    date not null,
  resale_value numeric(9,2) not null check (resale_value >= 0),
  resale_on    date not null,
  check (resale_on > bought_on)
);

-- ------------------------------------------------------------
-- Partage de véhicules par invitation.
-- owner_id et owner_email sont dénormalisés à dessein : les policies
-- de cette table ne référencent aucune autre table (invariant
-- anti-récursion RLS à préserver).
-- guest_id null = invitation en attente d'inscription.
-- ------------------------------------------------------------
create table public.vehicle_shares (
  id          uuid primary key default gen_random_uuid(),
  vehicle_id  uuid not null references public.vehicles(id) on delete cascade,
  owner_id    uuid not null references auth.users(id) on delete cascade,
  owner_email text not null,
  guest_email text not null,  -- toujours en minuscules (normalisé par invite_guest)
  guest_id    uuid references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (vehicle_id, guest_email)
);

create index vehicle_shares_owner_idx on public.vehicle_shares (owner_id);
create index vehicle_shares_guest_idx on public.vehicle_shares (guest_id);
create index vehicle_shares_pending_idx on public.vehicle_shares (guest_email)
  where guest_id is null;

-- ------------------------------------------------------------
-- Sécurité : le propriétaire gère ses véhicules et leurs saisies.
-- Un invité lit les véhicules partagés et leur historique, ajoute
-- des saisies et ne modifie ou supprime que les siennes.
-- Ne pas laisser les inscriptions publiques ouvertes (voir README).
-- ------------------------------------------------------------
alter table public.vehicles       enable row level security;
alter table public.fillups        enable row level security;
alter table public.vehicle_shares enable row level security;

create policy "proprio ou invité : lire les véhicules" on public.vehicles
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.vehicle_shares s
               where s.vehicle_id = vehicles.id and s.guest_id = auth.uid())
  );
create policy "proprio : ajouter un véhicule" on public.vehicles
  for insert to authenticated with check (user_id = auth.uid());
create policy "proprio : modifier ses véhicules" on public.vehicles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "proprio : supprimer ses véhicules" on public.vehicles
  for delete to authenticated using (user_id = auth.uid());

create policy "proprio ou invité : lire les pleins" on public.fillups
  for select to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = fillups.vehicle_id and v.user_id = auth.uid())
    or exists (select 1 from public.vehicle_shares s
               where s.vehicle_id = fillups.vehicle_id and s.guest_id = auth.uid())
  );

create policy "proprio ou invité : ajouter un plein" on public.fillups
  for insert to authenticated
  with check (
    exists (select 1 from public.vehicles v
            where v.id = fillups.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = fillups.vehicle_id and s.guest_id = auth.uid()))
  );

create policy "proprio ou auteur : modifier un plein" on public.fillups
  for update to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = fillups.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = fillups.vehicle_id and s.guest_id = auth.uid()))
  )
  with check (
    exists (select 1 from public.vehicles v
            where v.id = fillups.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = fillups.vehicle_id and s.guest_id = auth.uid()))
  );

create policy "proprio ou auteur : supprimer un plein" on public.fillups
  for delete to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = fillups.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = fillups.vehicle_id and s.guest_id = auth.uid()))
  );

alter table public.expenses          enable row level security;
alter table public.vehicle_purchases enable row level security;

-- Mêmes règles que les pleins : l'invité lit tout, ajoute, et ne
-- modifie ou supprime que ses propres saisies.
create policy "proprio ou invité : lire les dépenses" on public.expenses
  for select to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = expenses.vehicle_id and v.user_id = auth.uid())
    or exists (select 1 from public.vehicle_shares s
               where s.vehicle_id = expenses.vehicle_id and s.guest_id = auth.uid())
  );

create policy "proprio ou invité : ajouter une dépense" on public.expenses
  for insert to authenticated
  with check (
    exists (select 1 from public.vehicles v
            where v.id = expenses.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = expenses.vehicle_id and s.guest_id = auth.uid()))
  );

create policy "proprio ou auteur : modifier une dépense" on public.expenses
  for update to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = expenses.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = expenses.vehicle_id and s.guest_id = auth.uid()))
  )
  with check (
    exists (select 1 from public.vehicles v
            where v.id = expenses.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = expenses.vehicle_id and s.guest_id = auth.uid()))
  );

create policy "proprio ou auteur : supprimer une dépense" on public.expenses
  for delete to authenticated
  using (
    exists (select 1 from public.vehicles v
            where v.id = expenses.vehicle_id and v.user_id = auth.uid())
    or (created_by = auth.uid()
        and exists (select 1 from public.vehicle_shares s
                    where s.vehicle_id = expenses.vehicle_id and s.guest_id = auth.uid()))
  );

create policy "proprio : gérer le prix d'achat" on public.vehicle_purchases
  for all to authenticated
  using (exists (select 1 from public.vehicles v
                 where v.id = vehicle_purchases.vehicle_id and v.user_id = auth.uid()))
  with check (exists (select 1 from public.vehicles v
                      where v.id = vehicle_purchases.vehicle_id and v.user_id = auth.uid()));

-- Pas de policy INSERT ni UPDATE : les écritures ne passent que par
-- les fonctions SECURITY DEFINER plus bas (aucun insert forgé
-- possible via l'API, aucun WITH CHECK à sous-requête nécessaire).
create policy "partage : le proprio voit ses invitations" on public.vehicle_shares
  for select to authenticated using (owner_id = auth.uid());
create policy "partage : l'invité voit ses partages" on public.vehicle_shares
  for select to authenticated using (guest_id = auth.uid());
create policy "partage : le proprio révoque" on public.vehicle_shares
  for delete to authenticated using (owner_id = auth.uid());
create policy "partage : l'invité quitte" on public.vehicle_shares
  for delete to authenticated using (guest_id = auth.uid());

-- ------------------------------------------------------------
-- Stockage des photos de pompe (bucket privé) : chacun voit
-- les photos des saisies qu'il peut lire
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('pump-photos', 'pump-photos', false)
on conflict (id) do nothing;

create policy "proprio ou invité : voir les photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'pump-photos'
    and (
      owner_id = auth.uid()::text
      or exists (
        select 1 from public.fillups f
        join public.vehicles v on v.id = f.vehicle_id
        where f.photo_path = storage.objects.name
          and (v.user_id = auth.uid()
               or exists (select 1 from public.vehicle_shares s
                          where s.vehicle_id = v.id and s.guest_id = auth.uid()))
      )
    )
  );
create policy "proprio : envoyer une photo" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pump-photos' and owner_id = auth.uid()::text);
create policy "uploadeur ou proprio : remplacer une photo" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'pump-photos'
    and (
      owner_id = auth.uid()::text
      or exists (select 1 from public.fillups f
                 join public.vehicles v on v.id = f.vehicle_id
                 where f.photo_path = storage.objects.name and v.user_id = auth.uid())
    )
  )
  with check (
    bucket_id = 'pump-photos'
    and (
      owner_id = auth.uid()::text
      or exists (select 1 from public.fillups f
                 join public.vehicles v on v.id = f.vehicle_id
                 where f.photo_path = storage.objects.name and v.user_id = auth.uid())
    )
  );
create policy "proprio : supprimer ses photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pump-photos' and owner_id = auth.uid()::text);

-- Photos de factures : mêmes accès que les photos de pompe, à travers
-- la dépense qui les porte.
create policy "proprio ou invité : voir les factures" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'pump-photos'
    and exists (
      select 1 from public.expenses e
      join public.vehicles v on v.id = e.vehicle_id
      where e.photo_path = storage.objects.name
        and (v.user_id = auth.uid()
             or exists (select 1 from public.vehicle_shares s
                        where s.vehicle_id = v.id and s.guest_id = auth.uid()))
    )
  );
create policy "proprio : remplacer une facture" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'pump-photos'
    and exists (select 1 from public.expenses e
                join public.vehicles v on v.id = e.vehicle_id
                where e.photo_path = storage.objects.name and v.user_id = auth.uid())
  )
  with check (
    bucket_id = 'pump-photos'
    and exists (select 1 from public.expenses e
                join public.vehicles v on v.id = e.vehicle_id
                where e.photo_path = storage.objects.name and v.user_id = auth.uid())
  );

-- ------------------------------------------------------------
-- Fonctions de partage : invite_guest crée ou complète les partages
-- (idempotente ; l'e-mail part de l'Edge Function invite-guest),
-- claim_shares rattache au démarrage de l'app les invitations en
-- attente qui portent l'adresse de l'utilisateur connecté.
-- ------------------------------------------------------------
create or replace function public.invite_guest(p_email text, p_vehicle_ids uuid[])
returns jsonb
language plpgsql volatile
security definer set search_path = public, pg_temp
as $$
declare
  v_email    text := lower(trim(p_email));
  v_me       uuid := auth.uid();
  v_my_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_guest    uuid;
  v_owned    int;
begin
  if v_me is null then
    raise exception 'non authentifié' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'adresse e-mail invalide';
  end if;
  if v_email = v_my_email then
    raise exception 'impossible de partager avec soi-même';
  end if;
  if p_vehicle_ids is null or coalesce(array_length(p_vehicle_ids, 1), 0) = 0 then
    raise exception 'aucun véhicule sélectionné';
  end if;

  select count(*) into v_owned from public.vehicles
   where id = any(p_vehicle_ids) and user_id = v_me;
  if v_owned <> array_length(p_vehicle_ids, 1) then
    raise exception 'véhicule inconnu ou non possédé' using errcode = '42501';
  end if;

  select id into v_guest from auth.users where lower(email) = v_email limit 1;

  insert into public.vehicle_shares (vehicle_id, owner_id, owner_email, guest_email, guest_id)
  select vid, v_me, v_my_email, v_email, v_guest
  from unnest(p_vehicle_ids) as vid
  on conflict (vehicle_id, guest_email)
    do update set guest_id = coalesce(excluded.guest_id, vehicle_shares.guest_id);

  return jsonb_build_object(
    'user_exists', v_guest is not null,
    'invited', array_length(p_vehicle_ids, 1)
  );
end;
$$;

create or replace function public.claim_shares()
returns integer
language sql volatile
security definer set search_path = public, pg_temp
as $$
  with updated as (
    update public.vehicle_shares
       set guest_id = auth.uid()
     where auth.uid() is not null
       and guest_id is null
       and guest_email = lower(coalesce(auth.jwt()->>'email', ''))
    returning 1
  )
  select count(*)::int from updated;
$$;

-- ------------------------------------------------------------
-- Console d'administration : table admins invisible via l'API (RLS
-- sans policy), lue seulement par les fonctions ci-dessous.
-- ------------------------------------------------------------
create table public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

-- ------------------------------------------------------------
-- Garde d'accès.
-- is_admin() est appelable par tout utilisateur connecté :
-- c'est le test qui décide d'afficher l'onglet Admin au boot.
-- ------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql stable
security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public.assert_admin()
returns void
language plpgsql stable
security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'accès réservé aux administrateurs' using errcode = '42501';
  end if;
end;
$$;

-- ------------------------------------------------------------
-- Vue d'ensemble : KPIs + séries hebdomadaires en un seul
-- aller-retour.
-- Définition retenue d'un utilisateur « actif » : au moins une
-- saisie (fillups.created_at) dans la fenêtre, sur un de ses
-- véhicules ou encodée par lui sur un véhicule partagé. C'est
-- la mesure d'usage réel ; last_sign_in_at sous-estime (une
-- session PWA persistée ne le rafraîchit pas) et un login
-- sans saisie n'est pas de l'usage. signed_in_30d reste
-- exposé comme indicateur secondaire.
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
-- Liste des utilisateurs : left join depuis auth.users pour
-- que les comptes sans véhicule apparaissent, pagination via
-- count(*) over(), tri en liste blanche (jamais de SQL
-- dynamique).
-- Véhicules : les siens et ceux partagés avec lui. Saisies :
-- celles de ses véhicules et celles qu'il a encodées ailleurs
-- (un invité ne compte pas les saisies du propriétaire).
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
-- Détail d'un utilisateur (pour la fiche en bottom sheet).
-- storage.objects.metadata est du jsonb, size y est du texte :
-- le cast ::bigint est obligatoire.
-- Un véhicule partagé (shared) ne porte que les saisies encodées
-- par l'utilisateur, pas tout l'historique du propriétaire.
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

-- ------------------------------------------------------------
-- Santé technique. orphan_vehicles doit rester à zéro grâce
-- au on delete cascade de vehicles.user_id : c'est un canari.
-- ------------------------------------------------------------
create or replace function public.admin_health()
returns jsonb
language plpgsql stable
security definer set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'photo_count', (
      select count(*) from storage.objects o where o.bucket_id = 'pump-photos'),
    'photo_bytes', (
      select coalesce(sum((o.metadata->>'size')::bigint), 0)
      from storage.objects o where o.bucket_id = 'pump-photos'),
    'orphan_photos', (
      select count(*) from storage.objects o
      where o.bucket_id = 'pump-photos'
        and not exists (select 1 from public.fillups f where f.photo_path = o.name)
        and not exists (select 1 from public.expenses e where e.photo_path = o.name)),
    'missing_photos', (
      select count(*) from (
        select photo_path from public.fillups
        union all
        select photo_path from public.expenses) f
      where f.photo_path is not null
        and not exists (select 1 from storage.objects o
                        where o.bucket_id = 'pump-photos' and o.name = f.photo_path)),
    'stale_drafts', (
      select count(*) from public.fillups
      where is_draft and created_at < now() - interval '7 days'),
    'fillups_bytes',  pg_total_relation_size('public.fillups'),
    'vehicles_bytes', pg_total_relation_size('public.vehicles'),
    'orphan_vehicles', (
      select count(*) from public.vehicles v
      where not exists (select 1 from auth.users u where u.id = v.user_id))
  );
end;
$$;

-- ------------------------------------------------------------
-- Journal des appels aux API externes : chaque client écrit sa
-- trace, la console agrège (et purge au-delà de 30 jours).
-- ------------------------------------------------------------
create table public.api_log (
  id        bigint generated always as identity primary key,
  called_at timestamptz not null default now(),
  api       text not null check (char_length(api) <= 40),
  ok        boolean not null,
  status    int,
  ms        int,
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade
);

create index api_log_called_at_idx on public.api_log (called_at);
create index api_log_api_idx on public.api_log (api, called_at);

-- RLS : les clients écrivent leur propre trace, personne ne lit
-- via PostgREST — la lecture passe par la RPC admin ci-dessous.
alter table public.api_log enable row level security;

create policy "api_log_insert_own" on public.api_log
  for insert to authenticated
  with check (user_id = auth.uid());

create or replace function public.admin_api_stats()
returns jsonb
language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin();

  delete from public.api_log where called_at < now() - interval '30 days';

  return jsonb_build_object(
    'apis', coalesce((
      select jsonb_agg(x order by x->>'api')
      from (
        select jsonb_build_object(
          'api', api,
          'calls', count(*),
          'errors', count(*) filter (where not ok),
          'avg_ms', round(avg(ms)) ,
          'calls_24h', count(*) filter (where called_at > now() - interval '24 hours'),
          'errors_24h', count(*) filter (where not ok and called_at > now() - interval '24 hours')
        ) as x
        from public.api_log
        where called_at > now() - interval '7 days'
        group by api
      ) t), '[]'::jsonb),
    'days', coalesce((
      select jsonb_agg(x order by x->>'day')
      from (
        select jsonb_build_object(
          'day', to_char(date_trunc('day', called_at), 'YYYY-MM-DD'),
          'calls', count(*),
          'errors', count(*) filter (where not ok)
        ) as x
        from public.api_log
        where called_at > now() - interval '7 days'
        group by date_trunc('day', called_at)
      ) t), '[]'::jsonb)
  );
end;
$$;

-- ------------------------------------------------------------
-- Privilèges : Postgres accorde EXECUTE à PUBLIC par défaut et
-- PostgREST exposerait donc ces fonctions aux anonymes.
-- ------------------------------------------------------------
revoke execute on function public.invite_guest(text, uuid[]) from public, anon;
grant  execute on function public.invite_guest(text, uuid[]) to authenticated;
revoke execute on function public.claim_shares() from public, anon;
grant  execute on function public.claim_shares() to authenticated;
revoke execute on function public.is_admin() from public, anon;
grant  execute on function public.is_admin() to authenticated;
revoke execute on function public.assert_admin() from public, anon;
grant  execute on function public.assert_admin() to authenticated;
revoke execute on function public.admin_overview() from public, anon;
grant  execute on function public.admin_overview() to authenticated;
revoke execute on function public.admin_users(text, text, text, text, int, int) from public, anon;
grant  execute on function public.admin_users(text, text, text, text, int, int) to authenticated;
revoke execute on function public.admin_user_detail(uuid) from public, anon;
grant  execute on function public.admin_user_detail(uuid) to authenticated;
revoke execute on function public.admin_health() from public, anon;
grant  execute on function public.admin_health() to authenticated;
revoke execute on function public.admin_api_stats() from public, anon;
grant  execute on function public.admin_api_stats() to authenticated;

-- ------------------------------------------------------------
-- Nomination du premier administrateur : à exécuter UNE FOIS à
-- la main dans Dashboard > SQL Editor (pas d'email en dur dans
-- les migrations) :
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'votre-adresse@exemple.com'
--   on conflict do nothing;
-- ------------------------------------------------------------
