# Carbuvolt ⛽

Application web installable (PWA) pour suivre les pleins de carburant de la famille :
plusieurs véhicules, plusieurs utilisateurs, photos de la pompe, saisie hors ligne,
historique et statistiques (consommation L/100 km, coût mensuel, prix du litre).
Les autres dépenses (entretien, pneus, assurance…) donnent le coût réel de chaque voiture.

## Fonctionnement

- **Capture rapide** : pas le temps à la pompe ? Photographie l'écran de la pompe —
  le plein est enregistré « à compléter ». Plus tard, l'app lit les litres et le prix
  sur la photo, et tu les vérifies avant d'enregistrer. La lecture se fait sur le
  téléphone (lecteur de 15 Mo, téléchargé une seule fois).
- **Hors ligne** : chaque saisie (photo comprise) est gardée sur le téléphone
  jusqu'à ce que le serveur la confirme. Sans réseau, elle part au retour de la
  connexion.
- **Autres dépenses** : le bouton « + » enregistre aussi entretien, pneus, assurance…
  Avec le prix d'achat (facultatif), les stats montrent le coût tout compris.
- **Consommation** : calculée entre deux pleins *complets* avec kilométrage relevé ;
  les pleins partiels intermédiaires sont correctement comptés. En électrique, une
  charge partielle suffit si le % de batterie après la charge est noté. Un plein
  oublié, ou encore en photo à compléter, ne fausse plus le résultat.

## Mise en route (une seule fois)

### 1. Base de données Supabase

1. Ouvre le [dashboard Supabase](https://supabase.com/dashboard) du projet.
2. **SQL Editor → New query** : colle le contenu de `supabase/schema.sql` et exécute-le.
   Cela crée les tables, les règles de sécurité, le partage de véhicules, la console
   d'administration et le bucket de photos.

Ce fichier ne sert qu'à une installation neuve. Une base existante se met à jour avec
les fichiers de `supabase/migrations/` qui lui manquent, dans l'ordre des dates.

L'envoi des invitations et la gestion des comptes passent par deux fonctions à déployer
avec la CLI Supabase. Remplace d'abord `APP_URL` dans `invite-guest/index.ts` par l'URL
de ton application :

```bash
supabase functions deploy invite-guest --project-ref <ref-du-projet>
supabase functions deploy admin-account --project-ref <ref-du-projet>
```

### 2. Comptes de la famille

Chacun ne voit que ses propres véhicules et ceux qu'on a partagés avec lui :

| | Propriétaire | Invité |
|---|---|---|
| Véhicule | voir, modifier, supprimer, partager | voir |
| Prix d'achat | voir, modifier | ne voit rien |
| Pleins, recharges et dépenses | tout voir, ajouter, modifier, supprimer | tout voir, ajouter ; modifier et supprimer les siens |

1. Crée ton compte depuis l'écran de connexion de l'app
   (« Première fois ? Créer un compte »), puis ajoute tes véhicules.
2. Nomme-toi administrateur : exécute dans le **SQL Editor** la requête donnée à la fin
   de `supabase/schema.sql`, avec ton adresse.
3. Chaque autre propriétaire de véhicule crée son compte de la même façon.
4. Ensuite, **ferme les inscriptions** : Dashboard → **Authentication → Sign In / Up
   → désactiver "Allow new users to sign up"**.
5. Partage tes véhicules depuis l'app, avec l'adresse e-mail de chaque invité. Une
   personne sans compte reçoit un e-mail d'invitation pour choisir son mot de passe.
6. Optionnel : pour éviter l'étape du mail de confirmation, désactive
   **Authentication → Sign In / Up → Confirm email** avant de créer les comptes.

### 3. Développement local

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # calculs, compteur, garde-fous, envoi
```

`npm run build` lance aussi ces tests : un calcul cassé bloque la mise en ligne.

Les clés sont dans `.env` (voir `.env.example`).

### 4. Déploiement sur Vercel

```bash
npm i -g vercel    # si nécessaire
vercel             # depuis ce dossier, réponses par défaut
```

Puis dans les réglages du projet Vercel → **Environment Variables**, ajoute
`VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (valeurs de `.env`) et redéploie
(`vercel --prod`). Alternative : pousser le dossier sur GitHub et importer le
dépôt sur [vercel.com](https://vercel.com) — chaque `git push` redéploiera.

### 5. Installer sur les téléphones

Ouvre l'URL de production dans le navigateur du téléphone :

- **iPhone** (Safari) : Partager → « Sur l'écran d'accueil ».
- **Android** (Chrome) : menu ⋮ → « Installer l'application ».

## Structure

```
supabase/schema.sql     # schéma complet, pour une installation neuve
supabase/migrations/    # mises à jour d'une base existante
supabase/functions/     # invitations et gestion des comptes
src/lib/db.ts           # accès aux données + bascule hors ligne
src/lib/outbox.ts       # saisies gardées sur le téléphone jusqu'à confirmation
src/lib/sync.ts         # envoi des saisies en attente, pannes et refus
src/lib/stats.ts        # calculs de consommation et de montants payés
src/lib/cost.ts         # coût réel d'une voiture, réparti dans le temps
src/lib/odometer.ts     # repères du compteur pendant la saisie
src/components/         # écrans : connexion, saisie, historique, stats
```
