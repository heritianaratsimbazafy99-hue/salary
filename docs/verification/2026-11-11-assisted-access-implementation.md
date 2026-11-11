# Accès accompagné — implémentation et recette locale

Date : 11 novembre 2026. Branche de travail : `codex/airtel-assisted-password`, base `1c558bac616cfcbe390aca4901859a23064b8435`.

## Périmètre implémenté

Les lots du [plan](../superpowers/plans/2026-11-11-airtel-password-access-manual-whatsapp.md) couvrent les dossiers sans email, l'activation en présence, la connexion native téléphone/mot de passe derrière un identifiant stable, la récupération RH, le changement de téléphone, les imports mixtes et la copie d'annonce manuelle. Aucun client WhatsApp ni fournisseur SMS ajouté. Le [guide opérateur](../operations/assisted-employee-access.md) prépare le pilote et ses exceptions ; le [contrat technique](../operations/assisted-access-contract.md) décrit les invariants.

Deux migrations nouvelles : `20261111074308_assisted_employee_import_payroll_compat` et `20261111074328_assisted_employee_auth_registry`. Elles conservent le mode email par défaut et ferment les nouveaux enrôlements accompagnés (`enrollment_enabled=false`, agences vides). Le registre privé vérifie sessions, téléphone, preuve atomique et permissions ; l'ancienne session ne redevient pas autorisée après récupération.

## Preuves locales

| Contrôle | Résultat observé |
| --- | --- |
| Secrets, fichiers de cette tâche inclus dans l'index | Contrôle final sur 452 fichiers, aucun signalement |
| Lint | Aucune erreur ; deux warnings de navigation préexistants dans `ColumnMappingForm` et `PayrollImportUploadForm` |
| TypeScript | Réussite |
| Tests unitaires et intégration après mises à jour de dépendances | 654 tests, 72 fichiers, tous réussis |
| Build Next.js 16.4.2 | Réussite hors des restrictions de ports du sandbox |
| Audit des dépendances installées | 0 élevée, 0 critique, 11 modérées ; Zod 4.6.7 et Undici 7.30.2 |
| Reconstruction locale et suites SQL | Reset des migrations finales, helper restauré/réactivé, 18 suites SQL et 3 scripts migration/concurrence réussis |
| GoTrue natif et registre | Script reproductible réussi : activation, réconciliation, récupération, changement de téléphone, refus des anciens accès et nettoyage |
| Nouveaux scénarios navigateur | 8/8 réussis dans la recette globale, desktop et mobile, dont le parcours complet et l'import Airtel mixte |
| Navigateurs, ensemble des parcours | 98 scénarios distincts validés après les reprises ciblées détaillées ci-dessous |

Les commandes sont locales. Les clés sont lues dans `supabase status`, jamais dans les fichiers d'environnement de production pour les tests destructifs. Les tests utilisent des personnes fictives et des boîtes de capture locales.

## Scénarios sensibles éprouvés

- Numéros réservés/partagés refusés, tickets expirés, réémis et rejoués refusés ; aucune activation anticipée.
- Compte en configuration ou récupération : refus métier même avec un JWT signé. Réutilisation de l'ancien JWT refusée après retour à l'état actif ; REST et téléchargement PDF vérifiés dans le navigateur.
- Réponse Auth perdue après commit : réconciliation sur la preuve effective. Aucune mutation effectuée : clôture sous verrou permettant un nouveau ticket. Une preuve partielle ne suffit pas. Une course entre mutation native et réconciliation reste bloquée ou finalise une mutation prouvée.
- Création et changement de téléphone natifs en plusieurs écritures : les invariants sont vérifiés au commit, avec le même UUID Auth et profil. Une écriture tardive portant un ancien marqueur ne peut pas modifier durablement le mot de passe.
- Ajout d'une identité email alternative refusé, y compris confirmation native testée inutilisable ; voir la limite de livraison ci-dessous.
- Import Airtel mixte : fiches des deux circuits publiées, seule l'invitation email attendue émise. Mode manuel : aucun compte Auth improvisé, aucune invitation ni notification email créée.
- Secret absent des URL et du stockage persistant des formulaires ; ticket affiché temporairement. Masquage Sentry des champs de mot de passe/ticket/téléphone testé.

## Écarts natifs explicitement traités

Le CLI 2.109.1 désactive le provider téléphone sans fournisseur SMS. Le helper `scripts/operations/enable-local-phone-auth.mjs --local-only` rétablit uniquement le provider dans le conteneur local vérifié ; il conserve l'original pour restauration, sans faux identifiants de fournisseur. La CI exécute le même helper.

GoTrue v2.192.0 n'applique pas le minimum de longueur à `admin.createUser`. La validation serveur impose 15 caractères Unicode et au maximum 72 octets UTF-8 avant consommation du ticket. Aucun tronquage ou stockage de mot de passe applicatif.

Un appel direct hostile `auth.updateUser({email})` peut envoyer une confirmation SMTP **avant** le refus de l'écriture par GoTrue/Postgres. La recette native mesure cet effet, vérifie que l'email n'est pas attaché, consomme le lien pour prouver son refus et vérifie qu'aucune session n'est créée. Elle supprime uniquement son message de test. Le parcours accompagné autorisé n'effectue pas cet appel et n'envoie aucun email. Un Send Email Hook remplaçant tout le SMTP serait une évolution séparée, avec non-régression des comptes historiques ; il n'est pas introduit silencieusement ici.

## Limites et état distant

Aucune modification de production, configuration Auth hébergée, invitation réelle, souscription, preview, push ou ouverture de pilote dans cette recette. Les gates GitHub n'ont pas été exécutées à distance. L'architecture hébergée, les quotas réels et la possession des numéros devront être vérifiés avant ouverture réelle. Les preuves locales ne valent pas test de charge de 300 personnes sur le réseau Airtel.

Les comptes email déjà actifs ne sont pas convertis en masse ; l'ajout d'un premier email à un titulaire accompagné reste hors V1. Une évolution GoTrue qui réécrit le hash hors tentative autorisée peut être refusée : éprouver tout changement de version avant livraison. Les anciennes notifications sans rattachement à l'import ne sont pas attribuables dans les nouveaux compteurs par import.

Le retour arrière conserve la compatibilité nullable et les comptes existants. Après création de dossiers sans email, remettre l'ancien code ou les contraintes `NOT NULL` ne constitue pas un rollback sûr.

## Validation globale finale

`npm run verify:full` a exécuté le scan, le lint, le typage, les 654 tests, le build et la série complète de 98 E2E. La première série navigateur a obtenu **93 réussites et 5 échecs**, en 22,9 minutes : un scénario historique multirôle a atteint son budget global de 30 secondes, et quatre tests de navigation attendaient encore la liste de liens précédant l'ajout de « Récupérations d'accès ».

La trace du premier cas montre la navigation RH réussie à 29,36 secondes, après publication et exports valides ; son budget passe à 120 secondes comme les autres scénarios multirôles. L'attente du menu inclut le nouveau lien. Aucune assertion métier, de sécurité, de clavier ou de débordement n'a été retirée. La reprise des deux fichiers concernés sur desktop/mobile a obtenu **8/8 réussites** en 1,5 minute. Les 98 scénarios distincts sont ainsi validés ; on ne présente pas la première exécution de `verify:full` comme une commande sortie à zéro.

Les étapes restantes ont été exécutées après la reprise : advisors locaux sans anomalie et audit npm conforme au seuil `high`. Le lint ciblé des tests corrigés et les contrôles de diff passent. Les 18 suites SQL et les 3 scripts migration/concurrence ont été joués après un reset depuis les migrations finales, avec le helper téléphone réellement restauré puis activé. La preuve GoTrue native finale inclut le changement réel de téléphone et le nettoyage de ses fixtures. Une dernière revue statique indépendante des contrôles de commit et de session n'a identifié aucun nouveau contournement concret ; elle ne remplace pas ces tests.

Contrôle local après navigateurs : **0 profil, 0 salarié, 0 compte Auth, 0 session Auth, 0 registre accompagné, 0 agence de test et 0 objet Storage**. Le pilote est fermé et sa liste d'agences est vide. Les agences de démonstration du seed sont conservées. Aucun élément de ces résultats n'atteste une ouverture réelle ou un déploiement de production.
