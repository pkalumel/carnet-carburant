# Product Signals

Record observations before turning them into features. Keep evidence, interpretation, and proposed solution separate.

| ID | Date | Source | User/context | Observation or request | Affected job | Frequency/reach | Consequence | Confidence | Related feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | 2026-08-30 | Retour bêta-testeur (relayé par Patrick) | Conducteur VE/hybride, recharges à domicile | Trop de champs à la saisie ; à la maison il n'y a pas de compteur kWh, seulement le % de batterie du tableau de bord (relevé avant/après) ; les bornes publiques donnent kWh + prix | Enregistrer une recharge en < 10 s sans perdre la complétude | Chaque recharge domicile (quotidien pour un VE) | Saisies abandonnées ou fausses (kWh inventés), stats faussées | Haute (précision d'usage concrète, deux parcours distincts décrits) | Formulaire adaptatif 3 champs — livré, commit `79b5d08` |
| S2 | 2026-08-12 | Audit UX/UI (`docs/AUDIT-UX-UI.md`) | Parcours complet émulé (iPhone 13, données réalistes) | Constats d'ergonomie et d'accessibilité ayant mené au design « signalétique » et au crawler de vérification | Tous | — | — | Haute (audit outillé) | `scripts/verify-ux.mjs` |
| S3 | 2026-08-30 | Patrick, usage réel (capture d'écran) | Recharge du VW Caddy eHybrid (19,7 kWh utiles) sur borne : 21,44 kWh / 14,86 € | Deux fausses alertes sur une saisie légitime : « kWh > capacité » (la borne facture l'énergie délivrée, pertes ≈ 9 % incluses) et « conso inhabituelle » (9,7 vs 4,4 kWh/100 — km partagés essence/électrique sur un hybride) ; libellés « Batterie avant/après (optionnel) » débordant de la feuille | Confiance dans les garde-fous ; saisie sans friction | Chaque recharge borne d'un hybride | Fatigue d'alerte : « C'est normal » cliqué par réflexe, les vraies erreurs passeront | Haute (données réelles chiffrées) | Tolérance pertes + conso ignorée en bi-énergie + fix grille (décision `2026-08-30-tolerance-pertes-recharge`) |

| S4 | 2026-08-30 | Patrick, usage réel (capture d'écran) | Ouverture de la saisie via « + » sur iPhone | Le clavier s'ouvre automatiquement et fait défiler la feuille au milieu du formulaire (titre et véhicule hors écran) : « on ne sait pas trop où on est » ; la feuille partielle depuis le bas « ne s'intègre pas bien dans l'ergonomie » | Enregistrer en < 10 s sans désorientation | Chaque saisie | Recherche visuelle avant de taper, défiance envers l'écran | Haute (capture + verbatim) | Saisie plein écran sans clavier auto (décision `2026-08-30-saisie-plein-ecran`) |

| S5 | 2026-08-30 | Patrick, usage réel (capture d'écran) | Chaque lancement de la PWA | L'écran d'onboarding « Bienvenue ! Commence par ajouter le premier véhicule » clignote au démarrage avant l'accueil : l'app affichait l'état « aucun véhicule » pendant le chargement des données | Confiance au lancement | Chaque ouverture | Confusion (« c'est quoi cet écran ? ») | Haute (capture) | Drapeau `loaded` : rien n'est rendu avant le premier chargement |

| S6 | 2026-12-27 | Analyse complète de l'application (demandée par Patrick), scénarios rejoués sur une copie | Toute saisie avec compteur ; vue « Tous » de l'accueil | Le compteur « suggéré » est enregistré comme un relevé si personne n'y touche (11 800 km jamais lus dans le test) ; avec « Tous », les coûts au km de deux véhicules s'additionnent (15,9 c€/km affichés au lieu de 8,0) | Connaître la consommation et les coûts réels | Chaque saisie ; chaque ouverture de l'accueil avec deux véhicules | Statistiques fausses sans avertissement | Haute (reproduit) ; la part des relevés passés inventés est inconnue | Décision `2026-12-27-compteur-jamais-prerempli` |

| S7 | 2026-12-27 | Analyse complète de l'application (demandée par Patrick), scénarios rejoués sur une copie | Saisie avec un serveur lent, ou contenant une valeur que la base refuse | Application fermée pendant l'envoi : la saisie disparaît. Une saisie refusée reste en tête de file, bloque les suivantes, et ne peut être ni corrigée ni supprimée | Ne jamais perdre une opération | Réseau faible à la station ; toute valeur hors limites | Saisies perdues ou jamais synchronisées, sans explication | Haute (reproduit) ; fréquence réelle inconnue | Décision `2026-12-28-saisie-gardee-avant-envoi` |

| S8 | 2026-12-28 | Patrick, premier essai de la version `f1fc522` | Suppression d'une saisie sans réseau | « Impossible de supprimer hors ligne, j'ai une erreur ». Cause : une saisie déjà synchronisée ne se supprimait qu'avec du réseau | Corriger l'historique, même sans réseau | Toute suppression hors ligne d'une saisie déjà synchronisée | Message d'erreur, la saisie reste dans l'historique | Haute (verbatim, cause identifiée dans le code) | Corrigé — décision `2026-12-28-saisie-gardee-avant-envoi`, point 6 |

| S9 | 2026-12-27 | Analyse complète de l'application (demandée par Patrick), scénarios rejoués sur une copie | Ouverture de l'application sans réseau après expiration de la session, ou avec un serveur lent | Sans réseau et session expirée : 26 s d'écran vide, puis une page de connexion inutilisable. Serveur répondant en 8 s : 8 s d'écran vide | Enregistrer ou consulter dès l'ouverture, même sans réseau | Réseau absent ou faible à la station | Application inutilisable tant que le réseau ne revient pas, ou attente sans explication | Haute (reproduit) ; fréquence réelle inconnue | Corrigé — décision `2026-12-28-ouverture-sans-reseau` |

| S10 | 2026-12-28 | Patrick, demande directe | Propriétaire de plusieurs voitures | Enregistrer aussi l'entretien, les pneus, les réparations et toutes les autres dépenses, pour « voir au final combien coûte une voiture sur une utilisation sur X temps » | Connaître le coût réel d'une voiture | Chaque facture hors énergie | Le coût affiché ne couvre que l'énergie | Haute (demande de l'utilisateur principal) | `features/2026-12-28-depenses-vehicule` |

| S11 | 2026-12-29 | Comparaison avec Fuelio, Spritmonitor et Drivvo (demandée par Patrick), essais sur une copie | Un plein oublié, ou pris en photo et pas encore complété ; une voiture électrique jamais chargée à 100 % | 6,5 L/100 réels affichés 3,3 sur la période du plein manquant ; aucune consommation pour des charges notées « Partielle », même avec les % saisis | Connaître la consommation réelle | Chaque oubli ou photo en attente ; chaque charge partielle | Statistiques fausses ou absentes sans explication | Haute (reproduit) ; fréquence réelle inconnue | `features/2026-12-29-consommation-juste` |

| S12 | 2026-12-29 | Comparaison avec les meilleures applications, puis choix de Patrick | Photo prise à la pompe, chiffres recopiés plus tard | Lire automatiquement la photo, avec la lecture gratuite sur le téléphone plutôt qu'un service payant | Enregistrer sans recopier | Chaque photo prise | Brouillons qui traînent, consommation en attente | Moyenne (demande de l'utilisateur principal ; peu de photos prises jusqu'ici) | `features/2026-12-29-lecture-photo` |

## Review notes

### 2026-08-30

- New patterns: la complétude doit venir de l'adaptation du formulaire au
  contexte (domicile vs borne, carburant vs électrique), pas de champs
  supplémentaires.
- Contradictory evidence: aucune.
- Decisions: formulaire adaptatif à 3 champs par parcours ; kWh/coût des
  recharges domicile estimés depuis les % et **matérialisés** en base avec
  marquage `liters_estimated` ; statuts Complet / Complet—estimation /
  À compléter ; « Enregistrer et compléter plus tard ». Implémenté et vérifié
  (26 contrôles Playwright), commit `79b5d08`.
- Assumptions to test next: le parcours 3 champs atteint réellement « < 10 s » ;
  les membres renseignent la capacité batterie des VE (sinon le mode domicile
  reste inutilisable) ; le tarif domicile constant suffit.
