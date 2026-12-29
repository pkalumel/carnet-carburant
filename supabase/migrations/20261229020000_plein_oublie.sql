-- ============================================================
-- Plein ou recharge oublié : la saisie suivante le signale, et la
-- consommation repart d'elle au lieu de compter des kilomètres sans leur
-- énergie. N'ajoute qu'une colonne : les saisies existantes valent false
-- et leurs chiffres ne changent pas.
-- ============================================================

alter table public.fillups
  add column if not exists missed_before boolean not null default false;
