# Product Decision: L'application s'ouvre sur la copie du téléphone

- Date: 2026-12-28
- Status: accepted
- Related feature: Synchronisation hors ligne (UC10) · Signal S9

## Context

L'application attendait le serveur avant de montrer quoi que ce soit. Reproduit
sur une copie :

- session expirée et sans réseau : 26 s d'écran vide, puis la page de connexion,
  inutilisable sans réseau ;
- serveur répondant en 8 s : 8 s d'écran vide.

## Decision

1. L'application s'ouvre **tout de suite sur la copie du téléphone**, puis
   l'actualise.
2. Sans réseau, elle s'ouvre avec le **dernier compte connu**, même si la session
   a expiré. La session se renouvelle seule au retour du réseau, puis les saisies
   en attente partent (jusqu'à une minute ou deux).
3. La connexion n'est redemandée qu'après une **déconnexion** ou un **refus du
   serveur**. Les saisies en attente sont gardées.
4. Sans copie sur le téléphone, un écran « Chargement… » s'affiche, puis
   « Réessayer » en cas d'échec.
5. La copie est **propre à chaque compte**.
6. Une réponse obtenue **sans session valable** ne remplace jamais la copie du
   téléphone : le serveur renvoie alors une liste vide.

## Alternatives

| Alternative | Why not selected |
| --- | --- |
| Allonger la durée des sessions | Réglage du serveur, qui ne règle pas le réseau lent |
| Effacer la copie à la déconnexion | Ne couvre pas un changement de compte par lien d'invitation |

## Consequences

- Positive: l'historique et la saisie sont accessibles dès l'ouverture, avec ou
  sans réseau.
- Negative: les données affichées à l'ouverture peuvent dater de la dernière
  actualisation, le temps que le serveur réponde.
- Risks: la copie d'un compte déconnecté reste sur le téléphone, sans être
  montrée. La file des saisies en attente reste commune aux comptes. Après une
  longue coupure, supabase-js peut attendre une minute ou plus avant de
  renouveler la session.

## Reversal or review trigger

Un écran vide, une connexion redemandée sans déconnexion ou des données d'un
autre compte signalés à l'ouverture : reprendre le démarrage et la copie locale.
