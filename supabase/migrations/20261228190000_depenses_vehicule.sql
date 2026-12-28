-- ============================================================
-- Toutes les dépenses d'un véhicule, et ce qu'il coûte vraiment :
-- entretien, pneus, assurance…, plus le prix d'achat et la revente
-- estimée. N'ajoute que des tables et des droits : les pleins, les
-- véhicules et les partages ne changent pas.
-- ============================================================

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
-- Console d'administration : une facture n'est pas une photo orpheline.
-- Signature inchangée, les privilèges restent en place.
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
