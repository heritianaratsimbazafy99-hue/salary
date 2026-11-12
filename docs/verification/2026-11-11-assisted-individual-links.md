# Liens individuels d'accès salarié — recette locale

Date : 11 novembre 2026. Évolution de l'accès accompagné, sur demande du propriétaire : remplacer la saisie d'un ticket de 64 caractères par un lien envoyé manuellement sur le WhatsApp personnel déjà vérifié.

## Mise à jour du 12 novembre 2026 — validité de deux heures

À la demande du propriétaire, les nouveaux liens expirent désormais **deux heures après émission**. La migration `20261112054211_assisted_access_two_hour_links.sql` est appliquée en local uniquement ; elle ne prolonge pas les liens déjà émis. Le formulaire et les messages de copie annoncent cette nouvelle durée. L'usage unique et l'invalidation à la réémission sont conservés.

Vérifications ciblées : 15 tests de composants/liens passent, typage et lint ciblé passent ; la suite SQL du registre passe et annule ses fixtures. Elle contrôle l'échéance exacte de deux heures en activation, récupération et changement de numéro, ainsi que le refus des tickets expirés. Le test d'interface vérifie que le formulaire reste disponible après dix minutes et se ferme après deux heures. La recette initiale ci-dessous conserve les valeurs et preuves du 11 novembre.

## Périmètre livré

- L'opérateur prépare un lien puis copie soit ce lien, soit un message prêt à coller. Aucun envoi automatique, appel à une API WhatsApp ni statut de livraison.
- Le salarié ouvre le lien et saisit seulement son nouveau mot de passe et sa confirmation. L'identifiant de connexion est rappelé après succès. Le même parcours sert à l'activation, à la récupération et au changement de numéro autorisé par les RH.
- Les nouveaux tickets expirent dix minutes après émission. La nouvelle migration `20261111184104_assisted_access_short_lived_manual_links.sql` conserve les protections existantes et ne réécrit pas les migrations précédentes. Les tickets déjà émis conservent leur échéance initiale ; une réémission les révoque.
- Le lien porte le secret de 256 bits dans son fragment, retiré après lecture, sans persistance dans les cookies ou le stockage navigateur. Une ouverture, un aperçu ou un GET ne consomme rien ; la soumission du mot de passe déclenche la réservation à usage unique. La réouverture dans le même onglet est prise en charge.
- Les pages salarié interdisent l'envoi du referrer. Le filtrage Sentry couvre le fragment et les données de formulaire. Le presse-papiers et le message individuel contiennent volontairement le lien, à transmettre seulement au destinataire vérifié.

## Vérifications

- SQL `assisted-access.sql` et `assisted-employee-payroll.sql` : passent, avec contrôle de la durée exacte de dix minutes et rollback des fixtures.
- Intégration Auth native `assisted-auth-registry.mjs` : passe, dont activation, récupération, changement de numéro sans changement d'UUID, révocation des anciens JWT, réconciliation et concurrence. Aucun email dans le parcours applicatif autorisé. La limite native concernant un appel hostile d'ajout d'email reste celle documentée dans le contrat.
- Advisors locaux : aucun problème.
- Navigateur : les huit scénarios de `tests/e2e/assisted-access.spec.ts` passent sur Chromium ordinateur et mobile (2 minutes). Ils couvrent lien absent/malformé, suppression du fragment, réouverture dans le même onglet, absence de secret dans GET/historique/cookies/stockage, copie manuelle, expiration/réémission, activation, récupération, changement de numéro, refus des anciennes sessions, PDF et publication mixte avec email historique. Le GET et l'ouverture sont vérifiés sans consommation avant le POST.
- Un contrôle mobile supplémentaire passe pour la capture du formulaire vierge ; revue visuelle sans débordement ni champ de code.
- Nettoyage après navigateur : zéro profil, salarié, utilisateur Auth, session, compte assisté, agence de test et objet Storage. Pilote fermé, liste d'agences vide.
- `SENTRY_AUTH_TOKEN='' npm run verify:ci` : termine avec code zéro. Analyse de secrets, lint (zéro erreur, deux avertissements préexistants), typage, **664 tests sur 74 fichiers**, build Next et audit des dépendances passent. Le jeton Sentry est neutralisé pour empêcher une publication de sourcemaps pendant cette validation locale. L'audit conserve 11 vulnérabilités modérées préexistantes, aucune élevée ou critique.
- Le filtrage Sentry est testé sur les fragments capturés avant l'effacement client, les identifiants et la confirmation du mot de passe. Les tests de composants vérifient aussi la copie refusée par le navigateur, le masquage du reçu et une réponse tardive qui ne doit pas effacer un nouveau lien.

Journaux locaux : `/tmp/salary-individual-link-ci.log`, `/tmp/salary-individual-link-e2e.log`, `/tmp/salary-individual-link-mobile-capture.log`, `/tmp/salary-manual-links-db-advisors.log`. Capture vierge revue : `/tmp/salary-manual-link-mobile.png`.

## Limites et déploiement

Cette recette est locale. Aucun push, déploiement Vercel, preview, migration distante ou ouverture du pilote en production. L'activation du provider téléphone sur le projet Supabase hébergé reste à vérifier avant livraison, comme pour le parcours initial.

La recette navigateur teste la copie et l'ouverture du lien sur ordinateur et viewport mobile ; elle n'envoie aucun vrai message et ne prétend pas vérifier l'application WhatsApp native. La remise réelle à une personne et la vérification de son numéro restent des opérations humaines.

Guide mis à jour : [accès accompagné](../operations/assisted-employee-access.md). Contrat : [registre et liens individuels](../operations/assisted-access-contract.md).
