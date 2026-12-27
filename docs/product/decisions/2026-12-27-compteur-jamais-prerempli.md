# Product Decision: Le compteur n'est jamais prérempli

- Date: 2026-12-27
- Status: accepted
- Related feature: Formulaire adaptatif 3 champs · Signal S6

## Context

Le champ compteur était prérempli avec « dernier relevé + trajet habituel ».
Sans correction, cette estimation partait en base comme un relevé, sans
marquage. La consommation reposait alors sur des kilomètres inventés. Le même
calcul proposait un compteur trop élevé pour un plein fait juste après une
recharge, alors que la voiture n'avait pas bougé.

## Decision

1. Le champ reste **vide** tant que l'utilisateur n'a rien saisi ni touché. Le
   dernier relevé est rappelé dessous.
2. Un bouton sous le champ propose **un seul** repère :
   - « Même arrêt : X km » si le dernier relevé vient de l'autre énergie, moins
     de 2 h avant. La valeur est exacte et reprise telle quelle.
   - « Environ X km, à corriger » sinon. Le champ s'ouvre pour corriger les
     derniers chiffres.
3. Le compteur reste **facultatif**, comme avant.

## Alternatives

| Alternative | Why not selected |
| --- | --- |
| Garder le préremplissage et marquer la valeur « estimée » en base | Demande une migration et un traitement dans chaque calcul, pour une donnée sans valeur de mesure |
| Rendre le compteur obligatoire | Bloque la saisie à la pompe quand on n'a pas la valeur sous les yeux |
| Champ vide sans aucun repère | Oblige à retaper six chiffres à chaque saisie, et deux fois au même arrêt |

## Consequences

- Positive: un kilométrage en base a toujours été saisi ou choisi ; un plein
  juste après une recharge reprend le bon compteur en un toucher.
- Negative: un toucher de plus ; les kilométrages inventés déjà enregistrés ne
  se distinguent pas des vrais et ne sont pas corrigés.
- Risks: la part des saisies avec kilométrage (cible ≥ 80 %, `metrics.md`)
  peut baisser, parce qu'elle comptait aussi des valeurs jamais relevées.

## Reversal or review trigger

Part des saisies avec kilométrage sous 60 % (la baseline du 30 août) après un
trimestre → renforcer le rappel dans le formulaire, sans revenir au
préremplissage.
