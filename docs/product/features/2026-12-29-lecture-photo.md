# Feature: Lire les chiffres sur la photo

- Owner: Patrick
- Status: prête, pas encore en ligne
- Risk: medium (préremplit des chiffres enregistrés, premier usage de 15 Mo)
- Last updated: 2026-12-29

## Signal

S12, 29 décembre 2026 : la comparaison avec les meilleures applications propose la
lecture automatique des photos. Patrick demande de passer à la suite, et choisit la
lecture gratuite sur le téléphone plutôt qu'un service payant.

## User and context

Le conducteur pressé prend une photo à la pompe, puis recopie les chiffres plus tard.

## Problem

La photo évite la saisie à la pompe, mais pas le recopiage. Tant qu'il n'est pas fait,
la consommation de la période manque.

## Evidence

- Essai sur 37 photos publiques de pompes, surtout américaines, souvent du même écran :
  40 nombres sur 47 lus exactement en une seule lecture.
- Sur les 10 photos qui montrent le total et le volume : 8 couples exacts, 1 faux de
  4 centimes, 1 sans proposition, aucun chiffre aberrant. Le prix habituel était simulé.
- Tesseract, l'autre lecteur gratuit courant, n'a lu aucun nombre sur 19 de ces photos.

## Assumptions and unknowns

- Pompes, bornes et tickets européens : pas encore essayés sur de vraies photos.
- Durée et mémoire sur un vrai téléphone : inconnues (moins de 3 s sur ordinateur).

## Hypothesis

Si les chiffres se remplissent depuis la photo, les brouillons seront complétés en
quelques secondes et il en restera moins.

## Options considered

| Option | User effort | Error/data risk | Technical effort | Reversibility |
| --- | --- | --- | --- | --- |
| Lecteur sur le téléphone, PaddleOCR (retenue) | Vérifier | Moyen, réduit par le calcul | Moyen | Simple |
| Service d'IA payant, environ 2 centimes par photo | Vérifier | Non mesuré | Moyen, plus un compte et une clé | Simple |
| Tesseract sur le téléphone | Vérifier | Élevé | Faible | Simple |

## Selected direction

1. La lecture démarre seule à l'ouverture d'un brouillon avec photo, ou quand on joint
   une photo. Elle ne remplit que les champs vides et n'enregistre rien.
2. Si volume × prix unitaire = total sur l'écran, les chiffres sont proposés. Sinon, il
   faut deux lectures identiques et un prix unitaire proche du dernier payé avec ce
   véhicule, et l'app demande de comparer avec la photo. Dans le doute, rien n'est rempli.
3. Le lecteur se télécharge à la première photo, puis sert hors ligne.
4. Réglages → Lecture des photos permet de la désactiver sur l'appareil.

## Non-goals

- Lire le compteur, la date ou le nom de la station.
- Enregistrer sans vérification.
- Lire les factures des autres dépenses.

## Acceptance criteria

- Une valeur tapée n'est jamais remplacée.
- La photo n'est envoyée à aucun service extérieur.
- Sans lecture possible, la saisie se fait comme avant.

## Edge cases and recovery

- Prix dans une autre devise : le volume est repris, le prix reste à indiquer en euros.
- Recharge en % à domicile : pas de lecture.
- Navigateur trop ancien ou téléchargement coupé : message, saisie manuelle.
- Total d'un ticket après remise : le calcul ne concorde plus, l'app avertit ou se tait.

## Validation

- Riskiest assumption: les écrans des pompes et bornes de Patrick se lisent bien.
- Cheapest credible test: 5 à 10 de ses propres photos, avant la mise en ligne.
- Result: à venir.

## Success measures

- Nombre de brouillons orphelins de plus de 7 jours.
- Délai entre la photo et la complétion.
