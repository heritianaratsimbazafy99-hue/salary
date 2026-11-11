# Contre-vérification après l'erreur affichée dans Codex

Date : 11 novembre 2026. Commit vérifié : `dca9480b44345f82ab790c8b8d8896b55cc636e2`, branche `codex/airtel-assisted-password`.

## Conclusion

Le commit contient les 88 fichiers attendus et ses fichiers suivis sont inchangés après les vérifications. L'erreur affichée dans Codex n'a pas fait perdre le travail enregistré. Sa cause côté interface/service Codex n'est pas établie par cet audit du dépôt.

Aucune nouvelle régression fonctionnelle bloquante n'a été identifiée dans le périmètre examiné : accès accompagné, sessions et permissions, imports mixtes, notifications et navigation. Deux relectures indépendantes ont contrôlé respectivement l'authentification/SQL et les imports/paie/CI. Ces relectures statiques ne constituent pas un audit de sécurité exhaustif.

## Contrôles rejoués

- Scan de secrets, lint et typage réussis. Deux avertissements de navigation préexistants restent présents.
- **654 tests sur 72 fichiers réussis** avec `npm run test -- --maxWorkers=4`, après l'échec intermittent détaillé ci-dessous.
- Build de production réussi. Audit npm au seuil `high` réussi : aucune vulnérabilité élevée ou critique, 11 modérées restantes.
- Les deux migrations du parcours sont présentes dans l'historique Supabase local.
- `assisted-access.sql` et `assisted-employee-payroll.sql` réussis, fixtures annulées par rollback.
- `assisted-auth-registry.mjs` réussi : création native, réconciliation avec/sans mutation, concurrence, récupération, changement réel de téléphone, anciens accès refusés, conservation des UUID et nettoyage. L'effet email hostile déjà documenté reste mesuré : une confirmation inutilisable, supprimée de Mailpit ; aucun message dans les parcours autorisés.
- **16/16 E2E réussis**, desktop et mobile, en 6,4 minutes : accès accompagné, paie historique et navigation responsive. Les 98 scénarios de la recette précédente n'ont pas tous été rejoués ; leurs journaux et leurs reprises ont été recoupés.
- Advisors Supabase locaux : aucune anomalie.

## Réserve constatée : test de formulaire intermittent

La première exécution de `npm run verify:ci` a échoué sur `src/test/unit/admin-form.test.tsx:17` : l'attente de l'état « Enregistré » a expiré alors que le formulaire affichait encore « Enregistrement… ». Les 653 autres tests réussissaient. Cette exécution standard ne doit donc pas être présentée comme verte.

Le test a ensuite réussi seul (108 ms), puis la suite entière a réussi avec quatre processus. Cela indique une sensibilité à l'exécution parallèle/à la charge ; la cause exacte n'a pas été isolée. Ce test et son composant n'ont pas été modifiés par le commit audité. Aucun défaut fonctionnel du formulaire n'a été reproduit dans ce contrôle.

Recommandation : fiabiliser la synchronisation du test ou mesurer/borner la concurrence de la CI avant de considérer le contrôle par défaut comme parfaitement stable. Aucune assertion ni limite de temps n'a été modifiée pendant cet audit.

## Nettoyage et limites

Après les tests de cette contre-vérification : pilote fermé, aucune agence autorisée, aucun registre accompagné, compte Auth, session, profil, salarié, agence de test ou objet Storage restant. La modification automatique de `next-env.d.ts` a été restaurée. L'audit initial n'a modifié aucun code ; sa réserve a ensuite fait l'objet de la correction ci-dessous.

Aucun push, déploiement, envoi réel ni modification de production. La configuration Auth hébergée et l'ouverture humaine du pilote restent à valider avant mise en service. Les autres limites natives sont consignées dans [le rapport d'implémentation](2026-11-11-assisted-access-implementation.md).

## Correction de la réserve à la demande du propriétaire

Le test `src/test/unit/admin-form.test.tsx` pilote maintenant explicitement les deux réponses asynchrones de son action simulée. Chaque réponse est résolue dans `await act(async ...)`, afin que React termine la transition avant les assertions. Le test ne dépend plus du polling `waitFor` et de son délai implicite d'une seconde.

Les assertions sur la conservation de l'agence et sur la valeur transmise de la case à cocher sont maintenues. Le test vérifie aussi l'état d'enregistrement, la désactivation temporaire du formulaire, sa réactivation et les valeurs conservées après la deuxième réponse. Aucun composant applicatif, délai de test, nombre de processus ou configuration CI n'a été modifié.

Validation : test ciblé réussi, ESLint ciblé et typage réussis ; **`npm run verify:ci` sort à zéro avec les paramètres par défaut**, dont 654 tests sur 72 fichiers, build et audit au seuil `high`. Une seconde exécution de `npm run test` avec les paramètres par défaut réussit également (654/654). La réserve de synchronisation de ce test est corrigée. Les avertissements de navigation et les 11 vulnérabilités modérées précédemment documentés sont inchangés.
