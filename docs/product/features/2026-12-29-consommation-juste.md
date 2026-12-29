# Feature: Une consommation juste, même avec un oubli ou une charge partielle

- Owner: Patrick
- Status: livrée le 2026-12-29, à évaluer
- Risk: medium (calcul central, une colonne ajoutée aux pleins)
- Last updated: 2026-12-29

## Signal

S11, 29 décembre 2026 : Patrick demande ce que les meilleures applications font de
mieux. Fuelio gère le plein oublié, Spritmonitor la charge partielle.

## User and context

Tous ceux qui partagent une voiture : l'un oublie de saisir un plein, un autre ne prend
qu'une photo. En électrique, beaucoup s'arrêtent à 80 %.

## Problem

La période où un plein manque compte ses kilomètres sans leurs litres : la consommation
affichée est trop basse. Une voiture jamais chargée à 100 % n'en affiche aucune.

## Evidence

- Essai sur une copie : 6,5 L/100 affichés 3,3 (moyenne 4,3) avec un plein manquant.
- Même essai avec un brouillon photo : même erreur, jusqu'à ce qu'il soit complété.
- Charges de 40 à 80 % notées « Partielle » : aucune consommation.

## Assumptions and unknowns

- Les conducteurs notent le compteur et, en borne, le % après la charge.
- Les pertes de recharge ne sont pas comptées à domicile, comme avant.

## Hypothesis

Si l'app écarte les périodes incomplètes et utilise les % de batterie, les chiffres
affichés seront justes, et une voiture chargée à 80 % aura enfin les siens.

## Options considered

| Option | User effort | Error/data risk | Technical effort | Reversibility |
| --- | --- | --- | --- | --- |
| « Oubli avant » sur la saisie suivante (retenue) | Un toucher | Faible | Faible | Simple |
| Créer un faux plein estimé | Moyen | Élevé : chiffres inventés dans l'historique | Moyen | Difficile |
| Écarter seules les consommations trop basses | Aucun | Élevé : un vrai trajet sobre disparaîtrait | Faible | Simple |

## Selected direction

1. Une période qui contient un brouillon n'est pas calculée ; elle l'est dès qu'il est complété.
2. « J'ai oublié un plein avant », dans « Photo et détails » et dans l'éditeur. L'avertissement
   de consommation trop basse le propose directement.
3. En électrique, une charge partielle ouvre et clôt une période si son % après et la
   capacité de la batterie sont connus. Le % l'emporte sur « Charge complète ».
4. Une batterie remontée de plus de 2 points entre deux charges révèle une recharge manquante.

## Non-goals

- Deviner les litres ou le prix d'un plein oublié.
- Séparer les kilomètres électriques et thermiques d'un hybride rechargeable.

## Acceptance criteria

- Un plein oublié ou en brouillon n'abaisse jamais la consommation affichée.
- Trois charges de 40 à 80 % donnent deux consommations, égales à la valeur réelle.
- Sans oubli, les consommations des carburants ne changent pas.

## Edge cases and recovery

- Le signalement se retire dans l'éditeur ; la période redevient calculée.
- Capacité de batterie inconnue : seules les charges complètes comptent, comme avant.
- Hybride en mode recharge par le moteur : la batterie remonte sans borne, la période est écartée.
- Base pas encore migrée : la saisie part sans le signalement.

## Validation

- Riskiest assumption: le % après est noté en borne.
- Cheapest credible test: regarder les charges partielles de Patrick après un mois.
- Result: à venir.

## Success measures

- Part des charges partielles munies d'un % après et d'un compteur.
- Nombre de saisies marquées `missed_before`.
