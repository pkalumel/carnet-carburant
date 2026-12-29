# Carbuvolt — Spécifications fonctionnelles

> PWA familiale de suivi des pleins de carburant **et des recharges
> électriques** — plusieurs véhicules, plusieurs utilisateurs, partage par
> invitation, photos de pompe, saisie hors ligne, historique partagé,
> statistiques et console d'administration.
>
> Production : <https://carnet-carburant.vercel.app> · Code : `github.com/pkalumel/carnet-carburant`
>
> Dernière mise à jour : 29 décembre 2026 (pleins oubliés, consommation des charges
> partielles).

---

## 1. Vue d'ensemble

| Élément | Choix |
|---|---|
| Type | PWA installable (mobile d'abord) |
| Front | React + Vite + TypeScript |
| Backend | Supabase (PostgreSQL + Auth + Storage + fonctions edge) |
| Énergies | Carburant (litres) et électricité (kWh), selon le carburant du véhicule ; un hybride rechargeable enregistre les deux |
| Autres dépenses | Entretien, pneus, réparation, assurance, taxes, contrôle technique, parking et péages, autre ; prix d'achat et revente estimée en option |
| Partage | Chaque véhicule appartient à un utilisateur ; le propriétaire **invite** d'autres personnes par e-mail (RLS propriétaire/invité, voir §6) |
| Hors ligne | Création de saisies (photo comprise) en file d'attente locale, synchronisation automatique |
| Unités | €, litres, kWh, kilomètres — conso en L/100 km et kWh/100 km |

**Proposition de valeur** : enregistrer un plein ou une recharge en moins de
10 secondes — **3 données manuelles maximum par parcours**, tout ce qui est
calculable est calculé (au pire : une photo) — et en tirer des statistiques
fiables de consommation et de coût pour toute la famille.

---

## 2. Personas

### P1 — Patrick, le conducteur-administrateur
- **Profil** : parent, à l'aise avec la technologie, a mis en place l'application.
- **Contexte** : foyer en électrification (un hybride rechargeable, un
  électrique) ; recharge surtout à domicile, où il n'y a pas de compteur kWh —
  seulement le % de batterie du tableau de bord. Veut des chiffres fiables
  (L/100, kWh/100, coût mensuel, coût au km).
- **Objectifs** : saisie complète avec kilométrage ; stats par énergie ; inviter
  la famille sur ses véhicules.
- **Frustrations** : les carnets papier perdus, les tableurs jamais à jour, les
  apps à abonnement, les formulaires qui demandent des données qu'il n'a pas
  (kWh d'une recharge à la maison).

### P2 — Marie, la conductrice pressée
- **Profil** : conjointe, utilise l'app uniquement à la station.
- **Contexte** : plein en allant au travail, souvent pressée, réseau parfois
  médiocre à la station.
- **Objectifs** : moins de 10 secondes — une photo de la pompe suffit,
  quelqu'un (ou elle, plus tard) complétera les chiffres.
- **Frustrations** : les formulaires longs ; devoir transmettre le ticket.

### P3 — Théo, le jeune conducteur occasionnel
- **Profil** : enfant devenu conducteur, invité sur la seconde voiture.
- **Contexte** : fait rarement le plein, ne connaît pas les habitudes.
- **Objectifs** : une interface qui guide (3 champs, véhicule présélectionné) ;
  prouver qu'il a remis de l'essence.
- **Frustrations** : les apps où l'on peut « mal faire » sans s'en rendre compte.

---

## 3. Cas d'utilisation

### Diagramme d'ensemble

```mermaid
graph LR
    P1(["🧑 Patrick<br/>(propriétaire·admin)"])
    P2(["👩 Marie<br/>(pressée)"])
    P3(["🧑‍🎓 Théo<br/>(invité)"])

    subgraph App["Carbuvolt"]
      UC1["UC1 — Saisir un plein carburant"]
      UC2["UC2 — Saisir une recharge<br/>(domicile ou borne)"]
      UC3["UC3 — Capture rapide (photo seule)"]
      UC4["UC4 — Compléter un brouillon"]
      UC5["UC5 — Historique (consulter/modifier)"]
      UC6["UC6 — Statistiques"]
      UC7["UC7 — Gérer les véhicules"]
      UC8["UC8 — Partager un véhicule"]
      UC9["UC9 — S'authentifier"]
      UC10["UC10 — Synchronisation hors ligne"]
      UC11["UC11 — Console d'administration"]
      UC12["UC12 — Saisir une autre dépense"]
    end

    SB[("Supabase<br/>DB · Auth · Storage · Edge")]

    P1 --> UC1 & UC2 & UC4 & UC5 & UC6 & UC7 & UC8 & UC11 & UC12
    P2 --> UC3
    P3 --> UC1
    P1 & P2 & P3 --> UC9
    UC10 -.déclenché par le retour du réseau.-> App
    App --> SB
```

### UC1 — Saisir un plein carburant
| | |
|---|---|
| **Acteur** | Propriétaire ou invité du véhicule |
| **Préconditions** | Connecté ; au moins un véhicule |
| **Scénario nominal** | 1. Bouton « + » central (depuis n'importe quel onglet) → la saisie s'ouvre en **écran plein cadre** (en-tête fixe ✕ + titre ; le clavier n'apparaît qu'au premier tap sur un champ) · 2. Véhicule et énergie présélectionnés · 3. Saisir **litres** et **prix total** — le prix au litre s'affiche en ligne calculée, jamais saisi · 4. **Kilométrage** : champ vide, dernier relevé rappelé dessous ; un toucher reprend le compteur du même arrêt (l'autre énergie saisie moins de 2 h avant) ou une estimation « à corriger » (dernier relevé + trajet habituel) · 5. « Plein complet » présélectionné (mémorisé par énergie) · 6. Photo/notes/date/lieu dans les sections repliées ou automatiques ; une photo jointe remplit les litres et le prix encore vides (UC4) · 7. Enregistrer (bouton collant en bas) |
| **Alternatives** | 3a. Donnée requise manquante → bouton secondaire **« Enregistrer et compléter plus tard »** (brouillon « À compléter ») · 6a. Un plein précédent n'a pas été saisi → « J'ai oublié un plein avant » dans « Photo et détails », ou directement depuis l'avertissement de conso trop basse · 7a. Hors ligne, réseau lent ou refus du serveur → la saisie reste sur le téléphone (UC10) |
| **Postconditions** | Saisie visible par le propriétaire et les invités du véhicule, comptée dans les stats |

### UC2 — Saisir une recharge électrique
| | |
|---|---|
| **Acteur** | Propriétaire ou invité d'un véhicule électrique ou hybride rechargeable |
| **Préconditions** | Connecté ; pour le mode domicile : capacité utile de la batterie renseignée sur le véhicule (UC7) |
| **Scénario nominal** | Segment **« À domicile \| Borne ou station »**, dernière méthode mémorisée par véhicule. **À domicile** (pas de compteur kWh à la maison) : saisir **% batterie avant**, **% après**, **kilométrage** → l'app estime les kWh (capacité × Δ%) et le coût (tarif domicile) : « Environ 38,4 kWh — coût estimé 10,75 € », enregistrés avec le statut **Complet — estimation**. **Borne ou station** : saisir **kWh délivrés**, **prix total**, **kilométrage** — €/kWh calculé, % avant/après facultatifs dans « Photo et détails » |
| **Alternatives** | Domicile sans capacité renseignée → encart renvoyant vers Réglages · Borne avec prix vide et kWh saisis → chip « Recharge gratuite (0 €) » · Charge partielle en borne → les champs % s'affichent sous le choix · Recharge précédente oubliée → comme UC1 · % après ≤ % avant, ou hors de 0 à 100 → **bloquant** |
| **Postconditions** | kWh (mesurés ou estimés) matérialisés dans `liters`, coût dans `total_price` ; les estimations portent `liters_estimated` (badge « Estimé », exclues de la courbe de prix) |

### UC3 — Capture rapide
| | |
|---|---|
| **Acteur** | Tout membre (typiquement Marie) |
| **Scénario nominal** | 1. Bouton « Photo » de l'accueil · 2. Photographier l'écran de la pompe/borne · 3. L'app compresse la photo et crée un **brouillon** (date = maintenant, chiffres vides) ; le lieu le complète dès qu'il est trouvé, sans retenir la photo · 4. Bascule vers l'historique, badge « À compléter » |
| **Alternatives** | Hors ligne → brouillon + photo en file d'attente (UC10) |
| **Postconditions** | Brouillon horodaté et géolocalisé ; ignoré des stats tant qu'incomplet |

### UC4 — Compléter un brouillon
| | |
|---|---|
| **Acteur** | Tout membre ayant accès au véhicule (pas forcément l'auteur) |
| **Préconditions** | Un brouillon existe ; être en ligne, sauf s'il attend encore sur ce téléphone |
| **Scénario nominal** | 1. Accueil (carte « À compléter ») ou historique (bandeau) · 2. Ouvrir le brouillon — photo affichée au-dessus du formulaire · 3. Les litres ou kWh et le prix se remplissent d'après la photo, lue sur le téléphone ; le conducteur les compare avec elle · 4. Le même formulaire adaptatif que la création (3 champs par mode, y compris le mode % pour une recharge domicile) · 5. Enregistrer → statut définitif |
| **Alternatives** | 3a. Chiffres non reconnus, ou qui ne concordent pas entre eux ni avec le prix habituel du véhicule → rien n'est rempli, recopie à la main · 3b. Autre devise → seul le volume est repris · 3c. Lecture désactivée (Réglages → Lecture des photos) ou recharge en % à domicile → pas de lecture |

### UC5 — Consulter / modifier l'historique
Liste antichronologique groupée par mois (tableau sur desktop), filtrable par
véhicule (sélecteur global) et par type (Tous / Carburant / Recharges / Dépenses).
Une autre dépense (UC12) y figure au jour du paiement, pour le montant payé.
Chaque ligne : date, véhicule, litres ou kWh, prix, €/L ou €/kWh, kilométrage,
conso de la période close, lieu, auteur, badges (« ⚡ Recharge »,
« À compléter », « Estimé », « Partiel·le », « Plein oublié avant », « En attente », « Refusée »), vignette photo.
Toucher une ligne ouvre l'éditeur en plein écran (mêmes champs et garde-fous
que la création) ; glisser à gauche → Supprimer avec « Annuler » (6 s). Supprimer
fonctionne aussi sans réseau, même pour une saisie déjà synchronisée (UC10). Les saisies
en attente ou refusées se corrigent aussi sans réseau ; modifier une saisie déjà
synchronisée demande d'être en ligne. Un invité ne modifie ou ne supprime que
**ses** saisies.

### UC6 — Consulter les statistiques
- **Coût de la voiture** (`src/lib/cost.ts`) : tout compris, par mois, au km et par
  poste (carburant et recharges, perte de valeur, chaque catégorie de dépense).
  Une dépense répartie compte pour la part de ses mois comprise dans la période,
  même payée avant ; la perte de valeur se répartit par jour entre l'achat et la
  revente. Le total se divise par la durée réellement saisie. Pas de coût par mois
  avant 30 jours de saisies, ni de coût au km sans deux relevés de compteur à
  30 jours d'écart ; les kilomètres de la période suivent le rythme de ces relevés.
  Avec « Tous », les coûts mensuels s'additionnent.
- **Montants payés** : « Dépense par mois » et « Total dépensé » comptent pleins,
  recharges et autres dépenses au jour du paiement, sans étalement.
- **Par véhicule** : conso pondérée et par période (L/100 et/ou kWh/100), énergie
  au km (énergies additionnées pour un hybride), total dépensé, prix unitaire
  moyen (saisies dont le prix est connu), courbes de conso et de prix, dépense mensuelle.
- **Tous véhicules** : dépense mensuelle ventilée par véhicule ; énergie au km =
  coûts réunis divisés par kilomètres réunis.
- **Règles métier centrales** : la consommation se calcule **entre deux
  pleins/charges complets munis d'un kilométrage**, par énergie ; les volumes
  partiels intermédiaires sont additionnés dans la période.
  - **Charge partielle** : elle ouvre et clôt une période comme une charge complète
    si son % après et la capacité de la batterie sont connus. Énergie utilisée =
    kWh rechargés + capacité × (% après du début − % après de la fin). Une charge
    complète sans % compte pour 100 %.
  - **Saisie manquante** : une période n'est pas calculée si elle contient un
    brouillon, une saisie marquée « oubli avant » (`missed_before`) ou une batterie
    remontée de plus de 2 points entre deux charges. Le calcul repart de la saisie suivante
    au niveau connu. Le coût de la voiture, lui, ne peut pas compter un plein jamais saisi.

  Les brouillons sont exclus de tout le reste ; les recharges estimées comptent dans la conso et les
  coûts mais **pas** dans la courbe de prix (ce ne sont pas des prix de marché).

### UC7 — Gérer les véhicules
Ajouter (nom + plaque), puis en édition : carburant (Essence, Diesel, E85,
GPL, Hybride, Hybride rechargeable, Électrique — détermine les énergies
saisissables), et si l'électrique est possible : **tarif maison (€/kWh)** et
**capacité utile de la batterie (kWh)** — les deux paramètres du mode
« À domicile ». En option, **prix payé, date d'achat, revente estimée et date de
revente** : la perte de valeur entre dans le coût de la voiture (UC6). Seul le
propriétaire voit ces quatre chiffres. Suppression avec confirmation par frappe du nom (supprime
aussi les saisies). Seul le propriétaire modifie son véhicule.

### UC8 — Partager un véhicule
| | |
|---|---|
| **Acteur** | Propriétaire (invitation/révocation), invité (acceptation implicite) |
| **Scénario nominal** | 1. Réglages → Partage · 2. Saisir l'e-mail de l'invité et cocher les véhicules · 3. La fonction edge `invite-guest` crée le partage et envoie l'invitation (compte existant : partage immédiat ; sinon lien d'inscription vers `SetPasswordScreen`) · 4. À la première connexion, `claim_shares()` rattache les partages en attente au compte |
| **Droits de l'invité** | Voit les véhicules partagés et **tout leur historique**, autres dépenses comprises, mais pas le prix d'achat ; ajoute des saisies ; ne modifie/supprime que les siennes ; ne touche jamais aux véhicules. Garanti par RLS côté serveur (§6) |
| **Révocation** | Le propriétaire révoque, ou l'invité quitte le partage |

### UC9 — S'authentifier
E-mail + mot de passe (Supabase Auth). Création de compte depuis l'écran de
connexion, définition du mot de passe via lien d'invitation ou de
récupération (`SetPasswordScreen`). Changement de mot de passe dans Réglages.
La connexion n'est redemandée qu'après une déconnexion ou un refus du serveur,
jamais faute de réseau (UC10).
Les données étant isolées par RLS au niveau propriétaire/invité, un compte
inconnu ne voit **rien** ; fermer les inscriptions publiques après
l'installation familiale reste recommandé (hygiène, quota).

### UC10 — Synchronisation des saisies
Chaque saisie est **écrite sur le téléphone avant l'envoi** et n'en sort qu'une
fois confirmée par le serveur : fermer l'app pendant l'envoi ne perd rien.
L'écran attend 4 s au plus, puis l'envoi continue seul. Nouvel essai au retour
du réseau (`online`), à l'ouverture, au retour dans l'app et chaque minute.

- **Panne** (pas de réponse, serveur en erreur, session à renouveler) : la
  saisie reste « En attente ». Toast « N saisies synchronisées ✓ » à l'arrivée.
- **Refus** (valeur ou droits) : la saisie est marquée « Refusée » avec un motif
  lisible ; une bannière mène à la correction. Les autres saisies partent.
- **Correction ou suppression** possibles tant que la saisie attend, même si un
  envoi est en cours (la dernière version l'emporte sur le serveur).
- **Suppression d'une saisie déjà synchronisée** : possible aussi hors ligne. Elle
  disparaît tout de suite ; la ligne et sa photo sont effacées du serveur au retour
  du réseau. Si le serveur refuse, la saisie réapparaît. La **modifier** demande
  toujours le réseau.
- Les saisies sans photo partent d'abord ; la photo part avant la ligne en base,
  identifiant idempotent (doublon 23505 toléré).

**Ouverture** : l'app s'ouvre tout de suite sur la copie du téléphone, propre à
chaque compte, puis l'actualise.

- **Sans réseau**, elle s'ouvre avec le dernier compte connu, même si la session a
  expiré. La session se renouvelle seule au retour du réseau, puis les saisies en
  attente partent (jusqu'à une minute ou deux).
- **Connexion redemandée** (déconnexion ou refus du serveur) : les saisies en
  attente sont gardées.
- **Sans copie sur le téléphone** : écran « Chargement… », puis « Réessayer » en
  cas d'échec.

Le client tolère une base pas encore migrée : une colonne inconnue du serveur
est retirée et l'opération rejouée. Une valeur refusée n'est jamais effacée.

### UC11 — Console d'administration
Réservée aux comptes de la table `admins` (invisible via l'API ; contrôle
`is_admin()` côté serveur, RPC `SECURITY DEFINER`). Accessible via Réglages →
« Ouvrir la console d'administration » : vue d'ensemble (comptes, véhicules,
saisies, photos), liste et détail des utilisateurs (véhicules, derniers
pleins, actions dont la suppression de compte en cascade), santé du service,
journal d'usage des API externes sur 7 jours (`api_log`). Un invité y figure
avec les véhicules partagés avec lui et les saisies qu'il a encodées ; il est
« actif » s'il a encodé une saisie dans les 30 derniers jours.

### UC12 — Saisir une autre dépense
| | |
|---|---|
| **Acteur** | Propriétaire ou invité du véhicule |
| **Scénario nominal** | 1. « + », puis **Dépense** dans le choix du type (Carburant / Recharge / Dépense) · 2. **Catégorie**, **montant** et **date** (aujourd'hui d'office) · 3. « Répartir sur » : en une fois, 3 mois, 6 mois, 1 an ou 2 ans ; 1 an proposé pour assurance, taxes et contrôle technique, avec le montant par mois affiché · 4. Compteur, notes et photo de la facture facultatifs · 5. Enregistrer |
| **Alternatives** | Hors ligne ou refus du serveur → comme un plein (UC10) · Catégorie ou montant manquant → message sous le champ |
| **Postconditions** | Montant payé visible dans l'historique et le mois ; montant réparti dans le coût de la voiture (UC6) |

---

## 4. Diagramme de flux — enregistrer une opération

```mermaid
flowchart TD
    A(["Pompe ou borne,<br/>app ouverte"]) --> B{"Du temps pour<br/>saisir ?"}

    B -- "Non (Marie)" --> C["Bouton PHOTO (accueil)"]
    C --> D["Photo de l'écran"] --> E["Compression (≤ 1600 px)"]
    E --> F["BROUILLON<br/>(date + lieu, chiffres vides)"]

    B -- "Oui" --> G{"Énergie ?"}
    G -- "Carburant" --> H["litres · prix total · km<br/>(€/L calculé)"]
    G -- "Recharge" --> I{"Lieu ?<br/>(mémorisé par véhicule)"}
    I -- "À domicile" --> J["% avant · % après · km<br/>kWh et coût ESTIMÉS<br/>(capacité × Δ% · tarif maison)"]
    I -- "Borne/station" --> K["kWh · prix total · km<br/>(€/kWh calculé, 0 € = gratuite)"]

    H & J & K --> L{"Données requises<br/>complètes ?"}
    L -- "Non" --> M["« Enregistrer et<br/>compléter plus tard »"] --> F
    L -- "Oui" --> N["Garde-fous non bloquants :<br/>compteur en baisse · prix inhabituel ·<br/>kWh > capacité×1,35 · doublon < 10 min"]
    N --> O{"Réseau ?"}
    F --> O
    O -- "Oui" --> P["Envoi photo → Storage<br/>Insertion → PostgreSQL"] --> Q(["Coche ✓ + toast,<br/>visible par la famille"])
    O -- "Non" --> R["File d'attente locale<br/>(IndexedDB, photo incluse)"]
    R -.retour du réseau.-> S["flushOutbox()"] --> Q
```

---

## 5. Diagrammes de séquence

### 5.1 Saisie complète en ligne (UC1/UC2)

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant App as PWA (React)
    participant IDB as IndexedDB (cache)
    participant ST as Supabase Storage
    participant DB as Supabase PostgreSQL

    U->>App: 3 champs du parcours (+ photo éventuelle)
    App->>App: validate() par mode + garde-fous non bloquants
    App->>App: buildEntryValues() — kWh/coût estimés si domicile
    App->>ST: upload pump/{id}.jpg (si photo)
    App->>DB: INSERT fillups (id, …, battery_*_pct, liters_estimated)
    Note over DB: RLS propriétaire/invité<br/>price_per_liter calculé en base
    DB-->>App: 201
    App->>DB: SELECT fillups (rafraîchissement)
    App->>IDB: met le cache à jour
    App-->>U: Coche ✓ « Plein/Recharge enregistré·e »
```

### 5.2 Capture rapide hors ligne puis synchronisation (UC3 + UC10)

```mermaid
sequenceDiagram
    actor U as Marie
    participant App as PWA (React)
    participant OB as File d'attente (IndexedDB)
    participant ST as Supabase Storage
    participant DB as Supabase PostgreSQL

    U->>App: Bouton « Photo »
    U->>App: Photo de la pompe
    App->>App: downscalePhoto() + captureLocation()
    App->>OB: addToOutbox({id local, brouillon, photo})
    App-->>U: « Enregistré sur le téléphone — synchro dès que possible »

    rect rgb(240, 240, 240)
      Note over App: Plus tard — événement « online »
      loop chaque saisie en attente
        App->>ST: upload pump/{id}.jpg
        App->>DB: INSERT fillups (id idempotent, repli colonnes absentes)
        alt succès ou doublon (23505)
          App->>OB: removeFromOutbox(id)
        else échec réseau
          App->>App: stop — nouvel essai plus tard
        end
      end
      App-->>U: Toast « 1 plein synchronisé ✓ »
    end
```

### 5.3 Invitation d'un membre (UC8)

```mermaid
sequenceDiagram
    actor O as Propriétaire
    participant App as PWA (React)
    participant EF as Edge « invite-guest »
    participant DB as Supabase PostgreSQL
    actor G as Invité

    O->>App: Réglages → Partage : e-mail + véhicules
    App->>EF: inviteGuest(email, vehicleIds)
    EF->>DB: rpc invite_guest (SECURITY DEFINER)
    DB-->>EF: partages créés (guest_id null si compte inexistant)
    EF-->>G: e-mail d'invitation (lien SetPasswordScreen si nouveau)
    G->>App: première connexion
    App->>DB: rpc claim_shares()
    DB-->>App: partages rattachés au compte
    Note over G,DB: L'invité voit les véhicules partagés<br/>et tout leur historique (RLS)
```

---

## 6. Modèle de données

```mermaid
erDiagram
    AUTH_USERS ||--o{ VEHICLES : "possède"
    AUTH_USERS ||--o{ FILLUPS : "a créé"
    AUTH_USERS ||--o| ADMINS : "peut être"
    VEHICLES ||--o{ FILLUPS : "reçoit"
    VEHICLES ||--o{ EXPENSES : "coûte"
    VEHICLES ||--o| VEHICLE_PURCHASES : "a été acheté"
    VEHICLES ||--o{ VEHICLE_SHARES : "est partagé via"
    AUTH_USERS ||--o{ VEHICLE_SHARES : "invite / est invité"

    VEHICLES {
        uuid id PK
        uuid user_id FK "propriétaire"
        text name
        text plate "optionnel"
        text fuel "Essence…Électrique — détermine les énergies"
        numeric home_kwh_price "tarif domicile €/kWh, optionnel"
        numeric battery_kwh "capacité utile, optionnel"
        timestamptz created_at
    }
    FILLUPS {
        uuid id PK
        uuid vehicle_id FK
        timestamptz filled_at
        text energy "fuel | electric"
        int odometer_km "nullable"
        numeric liters "litres ou kWh ; null si brouillon"
        numeric total_price "nullable"
        numeric price_per_liter "GENERATED (total/liters)"
        bool is_full "complet ou partiel"
        bool is_draft "à compléter"
        smallint battery_before_pct "0-100, nullable"
        smallint battery_after_pct "0-100, nullable"
        bool liters_estimated "kWh estimés depuis les %"
        bool missed_before "une saisie manque avant celle-ci"
        text photo_path "bucket pump-photos"
        text notes
        double lat "nullable"
        double lng "nullable"
        text place "libellé du lieu"
        uuid created_by FK
        text created_by_email
    }
    EXPENSES {
        uuid id PK
        uuid vehicle_id FK
        date spent_on "jour du paiement"
        text category "maintenance | tires | repair | insurance | tax | inspection | parking | other"
        numeric amount "montant payé"
        smallint spread_months "mois couverts, null = en une fois"
        int odometer_km "nullable"
        text notes
        text photo_path "facture, bucket pump-photos"
        uuid created_by FK
        text created_by_email
    }
    VEHICLE_PURCHASES {
        uuid vehicle_id PK "propriétaire uniquement"
        numeric price
        date bought_on
        numeric resale_value "estimée"
        date resale_on "prévue"
    }
    VEHICLE_SHARES {
        uuid id PK
        uuid vehicle_id FK
        uuid owner_id FK
        text owner_email
        text guest_email "normalisé minuscules"
        uuid guest_id FK "null = invitation en attente"
    }
    ADMINS {
        uuid user_id PK "RLS sans policy : invisible via l'API"
    }
    API_LOG {
        text api "here | ocm | nominatim…"
        date day
        int calls
    }
```

**Statuts de complétude** (dérivés côté client, `src/lib/completeness.ts`) :
`Complet` (données réelles), `Complet — estimation` (`liters_estimated`,
kWh/coût calculés depuis les %), `À compléter` (`is_draft` ou donnée
indispensable manquante). Une saisie incomplète n'est jamais silencieusement
considérée comme complète.

**Garde-fous de saisie** (`src/lib/plausibility.ts` — avertissent sans
bloquer, sauf mention) : compteur ≤ dernier relevé (compteur identique admis
entre une recharge et un plein : même arrêt) ; prix unitaire hors
bornes (0,8–3 €/L, 0,05–1,2 €/kWh) ; kWh > capacité × **1,35** (marge des
pertes de recharge — une borne facture l'énergie délivrée) ; doublon du même
véhicule et de la même énergie à < 10 min ; conso à ±40 % de la moyenne (désactivé pour les
bi-énergie, leurs km étant partagés entre énergies ; trop basse, l'avertissement propose
« Plein oublié ») ; % après ≤ % avant
(**bloquant**).

**Sécurité** : RLS sur toutes les tables. Véhicules : lecture propriétaire ou
invité, écriture propriétaire uniquement. `vehicle_purchases` : propriétaire
uniquement, en lecture comme en écriture. Saisies et autres dépenses : lecture/ajout propriétaire
ou invité, modification/suppression propriétaire du véhicule ou auteur de la
saisie. `vehicle_shares` : écritures uniquement via fonctions
`SECURITY DEFINER` (`invite_guest`, `claim_shares`). `admins` : RLS sans
policy (table invisible via l'API). Bucket photos privé (URLs signées 1 h).
`price_per_liter` est une colonne générée : jamais envoyée par le client.

---

## 7. Exigences non fonctionnelles

| Domaine | Exigence |
|---|---|
| Hors ligne | L'app se charge sans réseau (service worker) ; création de saisies hors ligne ; consultation du dernier état connu (cache IndexedDB) |
| Compatibilité | Le client tolère une base en retard de migration : replis « colonne absente » sur insert et update ; défauts appliqués à la relecture (cache et outbox non versionnés) |
| Performance | Bundle initial ≈ 420 kB (stats à la demande) ; photos compressées ≤ 1600 px avant envoi ; lecteur de photos (15 Mo) téléchargé à la première lecture, puis gardé sur l'appareil |
| Accessibilité | Contrastes WCAG AA ; cibles tactiles ≥ 44 px ; focus visible ; `prefers-reduced-motion` ; libellés partout — vérifiés par `scripts/verify-ux.mjs` |
| Ergonomie mobile | 3 champs max par parcours ; saisie et édition en écran plein cadre (en-tête fixe, jamais de clavier automatique) ; claviers numériques ; virgule ou point ; thème clair/sombre (système ou forcé) ; saisie à une main |
| Fiabilité | Synchronisation idempotente (id fixes, doublon 23505 toléré) ; suppression optimiste avec « Annuler » (6 s) |
| Vie privée | Lieu retirable à la saisie ; aucune analytics client ; photos en bucket privé, lues sur le téléphone sans service extérieur |
| Coût | Gratuit à l'échelle familiale (Supabase free tier, Vercel hobby) ; usage des API externes (géocodage Nominatim) journalisé dans `api_log` |
| Limite connue | La **modification** d'une saisie déjà synchronisée exige d'être en ligne ; la **création** et la **suppression** fonctionnent hors ligne |
