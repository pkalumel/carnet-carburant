# Product Decision: Une saisie est gardée sur le téléphone avant l'envoi

- Date: 2026-12-28
- Status: accepted
- Related feature: Synchronisation hors ligne (UC10) · Signaux S7 et S8

## Context

L'application envoyait d'abord la saisie au serveur et ne l'écrivait sur le
téléphone qu'après un échec réseau. Fermée pendant l'envoi, elle perdait la
saisie. Tout refus du serveur était pris pour une panne : la saisie refusée
restait en tête de file, bloquait les suivantes et ne pouvait être ni corrigée
ni supprimée.

## Decision

1. Toute saisie est **écrite sur le téléphone avant l'envoi**, et n'en sort
   qu'une fois confirmée par le serveur. L'écran attend 4 s au plus, puis
   l'envoi continue seul.
2. Une **panne** (pas de réponse, serveur en erreur, session à renouveler) laisse
   la saisie en attente. Nouvel essai au retour du réseau, au retour dans
   l'application et chaque minute.
3. Un **refus** (valeur ou droits) marque la saisie « Refusée » avec un motif
   lisible, et n'arrête pas les autres. Une bannière mène à la correction.
4. Une saisie en attente ou refusée **se corrige et se supprime**, même sans
   réseau, y compris si un envoi est en cours.
5. Les saisies sans photo partent d'abord. La photo rapide est gardée sans
   attendre la position, qui complète la saisie ensuite.
6. La même règle vaut pour les **suppressions**, y compris d'une saisie déjà
   synchronisée : la demande est gardée sur le téléphone, la saisie disparaît tout
   de suite, puis la ligne et sa photo sont effacées du serveur au retour du
   réseau. Si le serveur refuse, la saisie réapparaît.

## Alternatives

| Alternative | Why not selected |
| --- | --- |
| Confirmer sans attendre le serveur du tout | Un refus n'apparaîtrait qu'après coup, formulaire fermé |
| Mettre de côté les saisies refusées sans prévenir | La perte resterait invisible |
| Synchronisation par le service worker (Background Sync) | Absente de Safari, donc de l'iPhone |

## Consequences

- Positive: fermer l'application ne perd plus rien ; une erreur ne bloque que
  la saisie concernée.
- Negative: la file porte plus d'états (envoyée, corrigée, supprimée, refusée),
  couverts par `src/lib/sync.test.ts`.
- Risks: modifier sans réseau une saisie **déjà synchronisée** reste impossible ;
  cette limite ne concerne plus que les modifications.
  Se déconnecter ne vide toujours pas la file.

## Reversal or review trigger

Une saisie signalée perdue ou en double, ou plus d'une saisie refusée par mois :
reprendre les motifs de refus et prévenir l'erreur dès le formulaire.
