# Feature: Toutes les dépenses d'une voiture, et son coût réel

- Owner: Patrick
- Status: livrée le 2026-12-28, à évaluer
- Risk: medium (nouvelles tables, nouveau parcours de saisie, nouveau calcul)
- Last updated: 2026-12-28

## Signal

S10, 28 décembre 2026, demande de Patrick : enregistrer aussi l'entretien, les
pneus, les réparations et toutes les autres dépenses autour de la voiture, pour
« voir au final combien coûte une voiture sur une utilisation sur X temps ».

## User and context

Le propriétaire (P1), à la maison ou au garage, facture en main. Un invité (P2,
P3) peut aussi payer une réparation ou un parking. Rien ne presse comme à la
pompe : la saisie d'un plein doit rester aussi rapide qu'avant.

## Problem

L'application ne connaît que l'énergie. Son « coût au km » laisse de côté
l'assurance, l'entretien et la perte de valeur, souvent plus lourds que le carburant.

## Evidence

- Demande directe de l'utilisateur principal.
- Budget moyen en France : 440 € par mois, dont 166 € d'acquisition, 101 €
  d'énergie, 58 € d'assurance et 48 € d'entretien (étude Roole, 2026). Chiffres
  français, cités comme ordre de grandeur.

## Assumptions and unknowns

- Patrick saisira aussi les petites dépenses (parking, péages).
- Une revente estimée à la louche suffit pour une décision.

## Hypothesis

Si le propriétaire peut noter chaque dépense et le prix d'achat, il saura ce que
coûte chaque voiture par mois et au km, et pourra comparer ou décider d'en changer.

## Options considered

| Option | User effort | Error/data risk | Technical effort | Reversibility |
| --- | --- | --- | --- | --- |
| Table séparée pour les dépenses (retenue) | Faible | Faible : les pleins ne changent pas | Moyen | Simple |
| Nouveau type dans la table des pleins | Faible | Élevé : litres, compteur et consommation à exclure partout | Faible | Difficile |
| Un seul montant annuel par catégorie | Très faible | Chiffres approximatifs, rien à vérifier | Faible | Simple |

## Selected direction

1. Le « + » propose Carburant, Recharge ou **Dépense** ; le plein reste le choix d'office.
2. Dépense : catégorie, montant et date. Compteur, note et photo de facture facultatifs.
3. **Payé et coût sont deux chiffres distincts.** L'historique, l'accueil et
   « Dépense par mois » montrent les montants payés, au jour du paiement. Le
   « Coût de la voiture » répartit une dépense sur les mois qu'elle couvre
   (un an proposé d'office pour assurance, taxes et contrôle technique).
4. **Prix d'achat moins revente estimée**, réparti par jour entre les deux dates,
   en option. Table à part, lisible du seul propriétaire.
5. Le coût se divise par la durée réellement saisie, jamais par la période demandée.
   Aucun coût par mois avant 30 jours de saisies.
6. L'ancien « Coût au km » devient « Énergie au km » : le nouveau compte tout.

## Non-goals

- Rappels d'entretien ou de contrôle technique : Patrick n'en veut pas (28 décembre 2026).
- Crédit, leasing, amortissement comptable, lecture automatique des factures.
- Compter les dépenses dans l'activité affichée par la console d'administration.

## Acceptance criteria

- Une dépense se saisit, se modifie, se supprime et se photographie ; elle se crée
  et se supprime aussi sans réseau.
- 600 € d'assurance répartis sur un an pèsent environ 150 € sur trois mois.
- Un invité voit et ajoute des dépenses, ne modifie que les siennes, et ne reçoit
  jamais le prix d'achat du serveur.
- Les consommations et l'énergie au km ne changent pas.

## Edge cases and recovery

- Dépenses plus anciennes que le premier plein : une note dit que l'énergie manque avant.
- Compteur absent, en recul, ou relevés à moins de 30 jours : pas de coût au km.
- Date de revente dépassée : la perte de valeur s'arrête, une note le signale.
- Base pas encore migrée : l'application fonctionne sans les dépenses ; une dépense
  saisie attend sur le téléphone.

## Validation

- Riskiest assumption: le chiffre affiché est compris et jugé juste.
- Cheapest credible test: Patrick saisit ses dépenses de l'année et compare.
- Result: à faire. Calcul couvert par `src/lib/cost.test.ts`, droits vérifiés sur une
  base de test (propriétaire, invité, étranger), parcours rejoués dans un navigateur.

## Success measures

- Metric: dépenses hors énergie saisies par véhicule et par mois
- Baseline: 0
- Target: au moins une par mois et par véhicule, et un prix d'achat renseigné
- Review date: 2027-03-31

## Instrumentation

- Requête SQL sur `expenses` et `vehicle_purchases` ; aucun suivi côté client.

## Production follow-up

- La migration `20261228190000_depenses_vehicule.sql` passe avant le code. La fonction
  `admin-account` se redéploie ensuite : elle efface aussi les factures quand un
  compte est supprimé.
