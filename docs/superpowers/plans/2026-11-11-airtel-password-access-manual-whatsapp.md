# Airtel — accès sans email et annonces WhatsApp manuelles

Date : 11 novembre 2026.
Statut : **implémentation locale et recette achevées**. Voir le [compte rendu de vérification](../../verification/2026-11-11-assisted-access-implementation.md). Aucun déploiement de ce parcours ni ouverture du pilote en production.
Base examinée : `main`, commit `1c558bac616cfcbe390aca4901859a23064b8435`.

Évolution demandée ensuite par le propriétaire : remplacer la saisie du ticket brut par un **lien individuel envoyé manuellement sur WhatsApp au numéro déjà vérifié**. Les sections ci-dessous intègrent cette décision ; les anciennes preuves de recette décrivent le parcours initial. Voir la [recette des liens individuels](../../verification/2026-11-11-assisted-individual-links.md). Le lien est à usage unique, valable deux heures, et ne déclenche aucun envoi automatique.

## 1. Résultat attendu

Permettre aux salariés Airtel sans adresse email d'activer leur espace en agence, puis de consulter leurs fiches internes avec un identifiant salarié et un mot de passe. Le responsable annonce manuellement la disponibilité des fiches sur WhatsApp. Aucun code de connexion, SMS ou message WhatsApp n'est envoyé automatiquement.

Objectif économique : **zéro frais API de messagerie pour ce parcours**, hors accès Internet, ligne téléphonique, développement, assistance et infrastructure existante. L'application diffuse une paie déjà validée ; elle ne devient pas un moteur de calcul réglementaire.

Le parcours email reste disponible et inchangé pour les comptes existants, Huawei et les rôles administratifs. Le pilote concerne 10 à 20 salariés Airtel, avant extension à l'effectif documenté de 300 personnes.

Ce document fixe le périmètre et les critères d'acceptation. Les preuves d'exécution sont séparées dans les documents de vérification et ne se déduisent pas des tâches listées ici. La livraison de production et les opérations humaines du pilote restent soumises aux conditions de la section 8. Aucune preview Vercel n'est prévue.

## 2. Décisions de conception et conditions à vérifier

| Sujet | Proposition V1 |
| --- | --- |
| Identifiant visible | Identifiant de connexion stable, unique globalement, généré par le système. Ne pas employer le matricule seul : il n'est unique que dans une agence. |
| Identité métier | Conserver UUID salarié, UUID profil, UUID Auth et rapprochement `(agence, matricule)`. Ne pas fusionner sur un nom, email ou téléphone. |
| Authentification | Supabase Auth conserve le stockage du mot de passe et la gestion des sessions. Le serveur résout l'identifiant visible vers un téléphone réel associé au compte, puis utilise l'authentification native téléphone + mot de passe. |
| Condition du parcours | Numéro personnel, distinct des autres titulaires et possession vérifiée en agence. La présence d'un numéro dans Excel ou dans le dossier privé ne vaut pas vérification. |
| Sans numéro individuel | Exception RH avant activation. Email existant si utilisable ; sinon remise de fiche par le circuit RH autorisé en attendant une décision distincte. La V1 ne promet pas de résoudre les téléphones partagés ou l'absence de numéro. |
| Premier accès | Ticket d'activation à usage unique remis confidentiellement ; le salarié choisit son mot de passe sur son téléphone. Aucun mot de passe temporaire ne doit ouvrir les fiches. |
| Récupération | Demande instruite par les RH avec vérification d'identité, révocation des anciens accès et nouveau ticket. Aucune récupération sur simple connaissance du matricule. |
| Annonce | Bouton « Copier l'annonce » après publication ; le responsable effectue lui-même l'envoi WhatsApp. Aucun SDK WhatsApp, Twilio, chatbot ou automatisation de WhatsApp Web. |
| Contacts | Email facultatif dans le dossier salarié ; téléphone d'authentification privé et distinct du simple contact RH. Aucun email fictif ni faux numéro. |

**Point de passage du lot 0 :** Supabase ne propose pas de connexion native par username. La combinaison téléphone + mot de passe doit être prouvée sans fournisseur SMS avec les versions du projet avant les autres lots d'authentification. Cette preuve locale est désormais disponible en section 10 ; elle ne valide pas la configuration hébergée. Aucun contournement par désactivation globale des confirmations email n'est autorisé.

Les durées, permissions et seuils ci-dessous décrivent la conception. Le contrat technique et les rapports de vérification distinguent leur implémentation, les tests locaux et leur éventuel déploiement.

## 3. État de départ audité sur main

Les chemins suivants sont relatifs à la racine du dépôt ; les migrations les plus récentes priment sur les définitions initiales.

| Comportement actuel | Fichiers concernés |
| --- | --- |
| Connexion par lien email, sans auto-inscription | `src/app/auth/login/page.tsx`, `src/lib/auth/magic-link.ts`, `supabase/config.toml` |
| Activation après preuve email, rattachement contrôlé au salarié | `src/lib/employees/activation.ts`, `src/lib/employees/linking.ts`, `supabase/migrations/20261023105206_agency_payroll_invitations_identity.sql` |
| Email obligatoire dans dossiers, profils et lignes d'import | `supabase/migrations/202606260001_core_schema.sql`, `src/lib/employees/import-schema.ts`, `src/lib/employees/agency-schemas.ts`, `src/lib/payroll/schema.ts` |
| Import salariés limité à trois colonnes | `src/lib/employees/import-parser.ts`, `src/lib/employees/import-service.ts`, `supabase/migrations/20261023105132_agency_employee_imports.sql` |
| Import natif Airtel complétant l'email par le dossier retrouvé au matricule | `src/lib/payroll/import-service.ts`, `docs/operations/native-payroll-formats.md` |
| Publication avant envois ; préparation des comptes et notifications liée à l'email | `src/lib/payroll/publish.ts`, `src/lib/employees/invitations.ts` |
| Invitations indépendantes de la publication et reprises email | `src/lib/employees/agency-invitations.ts`, `src/lib/payroll/retry-notifications.ts` |
| Notification contenant un lien au portail, sans PDF ni montant | `src/lib/notifications/resend.ts` |
| Téléphone privé libre, sans preuve de possession | `src/lib/hr/employees.ts`, `supabase/migrations/20261014120000_hr_employee_records.sql` |
| Autorisations par UUID et état métier, accès PDF authentifié | `src/lib/admin/auth.ts`, `src/lib/payslips/employee.ts`, `src/app/api/employee/payslips/[payslipId]/pdf/route.ts` |
| Changement d'email avec confirmations et conservation des UUID | `docs/operations/employee-email-change.md`, `supabase/migrations/20261023105502_agency_verified_email_change.sql` |

## 4. Parcours fonctionnels à construire

### 4.1 Préparation du dossier

1. Le responsable crée ou importe les salariés dans son agence, avec matricule, nom et mode d'accès. L'email peut être absent pour le mode accompagné.
2. Le système conserve le dossier en attente d'activation. Ni l'import ni une publication ne créent une session ou une preuve de possession du téléphone.
3. Le salarié se présente en agence. L'opérateur contrôle son identité selon le dossier et le protocole RH, puis constate la possession du numéro personnel, par exemple sur le téléphone déverrouillé et les informations du compte WhatsApp. Une capture transmise ou un numéro dicté ne suffit pas.
4. Le numéro est normalisé au format international, contrôlé contre les comptes existants et enregistré dans un espace privé. Le numéro WhatsApp peut différer du numéro de la SIM : enregistrer le numéro réellement démontré.
5. Enregistrer auteur, date, méthode et résultat de la vérification, sans copie de pièce d'identité, capture WhatsApp ou contenu de conversation dans les journaux techniques.

Le numéro n'est requis qu'au moment de l'enrôlement. L'import du personnel peut préparer un dossier incomplet. Deux emplois déjà rattachés au même titulaire peuvent partager son compte ; deux personnes différentes ne le peuvent pas. Une collision de téléphone appelle une revue RH, jamais un rattachement automatique.

### 4.2 Activation accompagnée

1. L'opérateur prépare un lien individuel valable deux heures, le copie puis l'envoie manuellement dans la conversation WhatsApp du numéro personnel déjà vérifié. Une nouvelle émission révoque l'ancien lien.
2. Le salarié clique sur ce lien et choisit son mot de passe, sans recopier identifiant ni ticket. Phrase de passe d'au moins 15 caractères, collage et gestionnaire de mots de passe autorisés, sans renouvellement périodique arbitraire. Appliquer la politique côté serveur avant les appels Supabase Auth et vérifier les créations administratives, récupérations et changements directs par API.
3. Le serveur valide le ticket, l'emploi, l'agence, le rôle cible et la preuve du numéro ; il réserve l'opération, prépare le compte Auth, puis finalise le rattachement.
4. Le compte ne devient utilisable qu'une fois la configuration Auth et les états métier cohérents. Une réponse Auth indéterminée maintient le compte bloqué pour réconciliation.
5. Le salarié se connecte ensuite avec son identifiant et son mot de passe. L'opérateur ne connaît jamais le mot de passe choisi.

Stocker seulement l'empreinte du ticket aléatoire de 256 bits. Le secret du lien figure uniquement dans le fragment `#identifier=…&ticket=…`, jamais dans la query HTTP ; il est retiré de l'adresse après lecture, sans stockage navigateur persistant. Aucun GET ou aperçu ne le consomme. Le presse-papiers et la conversation WhatsApp individuelle contiennent volontairement le lien ; aucun log, export collectif ou annonce de paie ne doit le contenir. Si le reçu est perdu avant copie, réémettre et invalider le précédent.

### 4.3 Connexion et consultation

- Deux entrées explicites : « Identifiant salarié et mot de passe » et « Recevoir un lien par email ».
- Résolution identifiant → compte exclusivement côté serveur, après limitation de débit. Le navigateur ne reçoit pas un annuaire des numéros.
- Utiliser `signInWithPassword` avec un client Auth propre à la requête. Ne pas installer une session salarié dans le client de service ou dans la session du responsable.
- Erreur publique générique pour identifiant inconnu, mot de passe incorrect, compte non activé ou suspendu. Ne pas exposer le téléphone par les erreurs.
- Limites persistantes par compte et IP, délai progressif et protection contre les rafales ; pas de verrouillage permanent déclenchable par un tiers. Propositions initiales à éprouver : 5 échecs par identifiant sur 15 minutes, seuil IP distinct adapté au réseau partagé des agences. Vérifier également les limites natives de Supabase Auth : contourner le formulaire Next.js ne doit pas supprimer les protections contre les essais de mots de passe.
- Les accès aux fiches, PDF, exports, documents RH et RPC restent soumis aux autorisations et à l'état du compte. Une session Auth valide ne suffit pas à autoriser un compte en activation/récupération.
- Le login gratuit ne s'appuie pas sur la présence de WhatsApp au moment de la connexion. Aucune demande de code n'est envoyée.

### 4.4 Mot de passe oublié et changement de téléphone

- L'écran « Mot de passe oublié » explique le recours à l'agence/RH sans demander d'email au salarié de ce mode.
- Le responsable peut signaler une demande dans son agence ; seul un opérateur RH autorisé ou superadmin la valide, avec motif et preuve d'identité. Un manager ne réinitialise pas un compte global ou multiemplois.
- À l'approbation, bloquer immédiatement les anciennes sessions par l'état métier et lancer leur révocation Auth. Le seul `signOut` n'invalide pas immédiatement un JWT déjà émis.
- Émettre un ticket de récupération, limité et à usage unique ; le salarié choisit un nouveau mot de passe. Remettre le compte en service uniquement après preuve du succès Auth et invalidation des accès antérieurs.
- Pour un nouveau numéro : preuve de possession et unicité, conservation du même UUID Auth/profil, blocage des modifications concurrentes et réconciliation des erreurs réseau. La perte de l'ancien téléphone ne rend pas la récupération impossible.
- Ne pas réactiver un emploi suspendu ou parti à l'occasion d'une récupération. Les comptes administratifs et les changements de rôle sont hors de ce mécanisme.

### 4.5 Publication et annonce manuelle

- L'import Airtel conserve les contrôles de paie et le rapprochement agence/matricule. Un matricule connu en mode accompagné ne nécessite plus d'email.
- Un matricule inconnu sans email doit d'abord être créé dans le dossier du personnel. Aucun compte actif n'est improvisé à partir d'une ligne de paie.
- La publication rend les fiches disponibles, indépendamment de l'activation. Elle n'envoie rien aux salariés en mode manuel.
- Après succès, le rapport affiche séparément fiches publiées, emails acceptés/échoués et salariés à informer manuellement.
- Le bouton « Copier l'annonce » produit uniquement : « Les nouvelles fiches sont disponibles dans votre espace MadajobPay : [URL de connexion]. Connectez-vous avec votre accès personnel. »
- Le responsable colle le message dans les échanges individuels ou le canal organisationnel déjà autorisé. L'application ne crée aucun groupe, ne révèle aucune liste de numéros et n'ouvre pas les conversations automatiquement.
- Aucun montant, PDF, mot de passe, ticket ou lien d'accès direct n'entre dans l'annonce. « Copié » signifie seulement copié ; aucune livraison ni lecture n'est déduite.

## 5. Modèle de données et frontières de sécurité

Les noms suivants sont proposés ; ils doivent être harmonisés avec les conventions du dépôt au lot 0.

### 5.1 Séparer moyens d'accès et modes de notification

- Au niveau du titulaire/profil : `auth_mode = EMAIL_LINK | ASSISTED_PASSWORD`. Ce mode gouverne l'accès au compte global ; le défaut historique reste `EMAIL_LINK`.
- Au niveau du dossier : `requested_access_mode` exprime le parcours souhaité avant rattachement à un compte, et `notification_mode = EMAIL | MANUAL` décrit le mode d'information propre à cet emploi. Le défaut de notification reste `EMAIL`. Une préférence d'emploi ne modifie jamais à elle seule le mode Auth du titulaire ; les conflits entre emplois sont arbitrés par les RH.
- Au niveau du titulaire Auth : identifiant de connexion unique, numéro normalisé privé, preuve de vérification et état d'enrôlement. Ne pas dupliquer des credentials par emploi d'une même personne.
- Conserver l'email métier lorsque présent ; rendre `employees.email`, `profiles.email`, `payroll_import_rows.employee_email` et `employee_import_rows.email` nullable selon le parcours. Exiger toujours un email pour les profils non salariés et les parcours email.
- Conserver les contraintes de format et d'unicité sur les valeurs non nulles. Adapter explicitement comparaisons SQL, `GROUP BY`, jointures et détection des doublons : plusieurs valeurs nulles ne constituent pas un conflit d'identité.
- Un email absent dans un import n'efface pas l'email existant. Un email fourni mais contradictoire reste un conflit.
- Conserver `employee_invitations` et `notifications.recipient_email` pour le circuit email uniquement ; ne pas y insérer de numéro ou d'adresse synthétique.
- Exposer seulement un état d'accès et un numéro masqué dans les listes autorisées. Le responsable reçoit un droit ciblé d'enrôlement dans son agence, pas l'accès à l'ensemble des coordonnées privées RH.

### 5.2 Tables privées proposées

| Objet | Données principales et invariants |
| --- | --- |
| Registre d'accès accompagné | UUID titulaire, identifiant unique, mode, état, référence de contact vérifié, révision. État initial sans droits métier. |
| Vérification de contact | Numéro privé, méthode, auteur, date, révocation ; unicité par titulaire, jamais par simple nom. |
| Tickets d'accès | Empreinte, finalité `ACTIVATION/RECOVERY`, expiration, consommation/révocation, auteur, révision cible. Un seul ticket en cours par finalité et titulaire. |
| Tentatives de configuration Auth | UUID de tentative, état `PENDING/RUNNING/SUCCEEDED/FAILED/INDETERMINATE`, résultat minimal, dates. Aucun mot de passe ou ticket brut stocké. |
| État de sécurité des sessions | Version d'accès ou seuil de sessions et références de révocation permettant de rejeter un ancien JWT après récupération. Vérification côté base pour toutes les lectures concernées. |

Conserver ces données hors du schéma exposé, avec privilèges minimaux. Les RPC de service vérifient l'acteur et son agence côté serveur/base. Les utilisateurs ne modifient jamais eux-mêmes leur état de vérification, version d'accès ou rôle via `user_metadata`.

### 5.3 Atomicité et contournements à traiter

La création/mise à jour Auth et les transactions métier ne sont pas une transaction unique. Utiliser réservation, identifiant de tentative, états explicites et réconciliation. Ne pas relancer aveuglément une mutation Auth après timeout. La finalisation vérifie le résultat effectif et la tentative courante ; un ancien retour réseau ne termine pas une nouvelle demande.

Les restrictions doivent tenir face aux appels directs à Supabase Auth, REST, RPC et Storage, pas seulement aux pages Next.js. Tester notamment : changement direct du mot de passe/numéro, lien magique historique, session obtenue pendant une récupération et JWT antérieur réutilisé après réactivation. L'état applicatif ne peut être avancé par une simple modification de profil utilisateur.

Invariant du mode accompagné : le numéro effectif du compte Auth doit correspondre au contact vérifié du registre privé. Un changement direct via `auth.updateUser` ne constitue pas une nouvelle preuve. Toute divergence bloque les accès concernés jusqu'à réconciliation ; ne pas faire confiance au seul téléphone contenu dans un JWT ancien.

Pour les comptes accompagnés, l'accès aux données exige une session autorisée, postérieure à la dernière récupération et encore valide selon le mécanisme retenu. Un token ancien doit rester refusé même après retour à l'état actif. Les lecteurs en `service_role` appliquent le même contrôle avant toute lecture pour le salarié.

La confirmation administrative d'un numéro n'intervient qu'après vérification manuelle enregistrée. Ne pas confondre cette preuve avec un OTP reçu, ni confirmer une valeur uniquement pour passer un contrôle technique. Les routes pouvant déclencher SMS/WhatsApp restent désactivées ou empêchées par une configuration éprouvée ; aucun fournisseur payant n'est configuré pour ce parcours.

## 6. Lots d'implémentation et critères de sortie

### Lot 0 — preuve technique locale et inventaire

- Lire les guides Next.js pertinents dans `node_modules/next/dist/docs/` avant tout code ; relever les versions Supabase/CLI et vérifier les documentations correspondantes sans upgrade implicite.
- Avec données fictives et sans fournisseur de messages, démontrer téléphone + mot de passe, confirmation accompagnée, reset, changement de numéro sur le même UUID et cookies SSR.
- Démontrer qu'aucun SMS/email/WhatsApp n'est envoyé et qu'aucune route Auth directe ne contourne les états d'activation/récupération.
- Démontrer l'invariant numéro Auth/contact vérifié et l'application effective de la politique de mot de passe, y compris par API directe ; vérifier les effets des réglages Auth globaux sur les comptes existants.
- Établir le mécanisme d'invalidation effective des anciennes sessions, y compris dans les fonctions RLS et les chemins de service.
- Recenser les usages email non nulls, les créations de profil et les fonctions privées d'autorisation courantes, pas seulement les migrations initiales.
- Préparer l'inventaire des exceptions du pilote : numéros partagés, conflits, comptes déjà activés, multiemplois. Les données réelles restent hors du dépôt.

**Sortie :** décision d'architecture courte avec preuves locales. Si cette combinaison exige un fournisseur payant ou une confirmation non justifiable, documenter l'écart et réviser l'architecture avant la suite ; ne pas substituer silencieusement un faux email ou une authentification maison.

### Lot 1 — migrations et compatibilité

- Préparer des migrations nouvelles, sans modifier les migrations déjà appliquées : modèle nullable, modes, registre privé, tickets, audit, permissions et contrôles de session.
- Mettre à jour les dernières RPC de création RH/agence, imports, revue et publication ; conserver fingerprints et révisions. Un changement de contact/mode/identité après revue invalide cette revue.
- Adapter types et lecteurs aux valeurs nulles, y compris annuaires, exports, PDF, rapports RH et interfaces admin.
- Ne créer aucune donnée sans email tant que tous les consommateurs ne sont pas compatibles. En production future, distinguer livraison de compatibilité, application des migrations et activation du parcours.

**Sortie :** ancienne population et anciens parcours inchangés ; plusieurs dossiers sans email acceptés uniquement dans le mode prévu ; aucune fuite interagence ni extension de rôle.

### Lot 2 — dossiers et import du personnel

- Adapter `src/lib/employees/{agency-schemas,import-schema,import-parser,import-service,agency-management}.ts` et `src/lib/hr/employees.ts`.
- Ajouter un modèle d'import versionné avec mode d'accès/notification ; conserver la lecture du modèle historique `matricule, nom_complet, email`.
- Adapter `src/components/employees/EmployeeImportReview.tsx`, `EmployeeImportUpload.tsx` et `src/components/agency-employees/EmployeeList.tsx`, ainsi que les formulaires agence/RH.
- Afficher « Accès à préparer », « Activation en attente », « Actif » et « Intervention RH nécessaire » avec actions adaptées aux permissions.
- Ne générer ni compte actif ni ticket lors d'un upload, d'un aperçu ou d'une création de dossier.

**Sortie :** import mixte ancien/nouveau format, collisions, absence email, double clic et révisions concurrentes vérifiés.

### Lot 3 — activation et connexion

- Créer les modules proposés `src/lib/employees/assisted-access.ts` et `src/lib/auth/employee-password.ts` pour isoler les opérations métier et Auth.
- Étendre `src/app/auth/login/page.tsx` et ajouter les écrans sous `src/app/auth/employee/` ; garder le parcours email existant.
- Implémenter vérification accompagnée, tickets, choix du mot de passe, erreurs publiques génériques, limites persistantes, configuration Auth et finalisation idempotente.
- Adapter les gardes serveur et les politiques SQL pour refuser les comptes en attente ainsi que les sessions périmées du point de vue métier.
- Exclure explicitement toute cible privilégiée de ces opérations, même si elle partage un email, téléphone ou rattachement historique avec un salarié.

**Sortie :** un dossier fictif Airtel sans email atteint son espace et son PDF ; aucun secret temporaire n'ouvre une fiche avant finalisation.

### Lot 4 — récupération, changement de numéro et comptes existants

- Implémenter les demandes agence et le traitement RH, les preuves, l'audit, la révocation effective, les tickets de récupération et la réconciliation.
- Préserver UUID et fiches lors d'un changement de numéro. Détecter les titulaires multiemplois et effectuer leur arbitrage global côté RH.
- Au lancement, créer prioritairement les accès de salariés non activés. Ne pas convertir en masse les comptes email actifs.
- Si un compte email existant doit adopter le mode accompagné, prévoir une transition explicite sur le même UUID : preuve du titulaire, révocation des invitations/tentatives en attente, définition claire du maintien ou retrait du login email et contrôle des envois déjà en file.
- L'ajout d'un premier email à un compte sans email n'emprunte pas aveuglément l'ancien parcours de double confirmation. Le garder indisponible en V1 avec indication RH tant que son parcours dédié n'est pas validé.

**Sortie :** ancien ticket, ancien mot de passe et anciennes sessions ne donnent plus accès après récupération ; aucun emploi suspendu n'est réactivé et aucun compte n'est fusionné.

### Lot 5 — paie et communication manuelle

- Adapter `src/lib/payroll/{schema,import-service,publish,retry-notifications}.ts`, `src/lib/employees/{invitations,agency-invitations,resend-invitations}.ts` et les RPC de publication.
- Employer les UUID salariés pour dispatcher les parcours ; ne plus dépendre d'une table de correspondance par email pour les salariés sans email.
- Filtrer les invitations et reprises email selon le mode courant juste avant envoi. Préserver les protections du changement d'email et les livraisons incertaines.
- Adapter les rapports d'import et `src/components/imports/{PublishImportButton,InvitationConfirmation,ResendInvitationsButton}.tsx` ; ajouter l'annonce générique à copier après publication réussie.
- Ne pas créer de notification email en échec pour une personne à informer manuellement. Conserver la signification historique de `SENT` : acceptation fournisseur, pas réception.
- Aucun suivi individuel WhatsApp en V1. Un éventuel journal d'annonce devra utiliser « préparation » ou « envoi déclaré par l'opérateur », distinct des statuts fournisseur.

**Sortie :** un import mixte publie toutes les fiches autorisées et envoie uniquement les emails attendus ; le texte copié ne contient aucune donnée individuelle.

### Lot 6 — recette complète, documentation et pilote

- Étendre les tests existants au lieu de dupliquer tous les scénarios : `employee-activation`, `employee-linking`, `employee-import`, `native-import-flow`, `publish`, `retry-notifications`, `auth-guards` et `sentry-auth-privacy` dans `src/test/unit/`.
- Étendre les E2E `agency-employee-imports`, `native-payroll`, `authenticated-payroll`, `agency-payroll-invitations`, `employee-email-change` ; ajouter une suite dédiée activation/récupération par mot de passe.
- Ajouter des suites SQL de permissions/états/session et les inscrire dans la CI. Après un reset local, rejouer toutes les suites SQL inscrites dans `.github/workflows/ci.yml`.
- Exécuter `npm run verify:full` et les suites SQL concernées, exclusivement avec les clés et services locaux. Une seule personne/agent possède les mutations DB et les services E2E partagés à un instant donné.
- Documenter l'enrôlement, les exceptions, le support et la réconciliation dans un nouveau guide opérationnel. Mettre à jour `docs/operations/native-payroll-formats.md` et `docs/operations/capacity-airtel-huawei.md` avec des volumes distinguant email et manuel.
- Préparer un pilote de 10–20 salariés avec téléphone individuel, puis mesurer réussite d'activation, autonomie de connexion et demandes de récupération avant extension à 300.

**Sortie :** parcours complet vérifié localement, guide opérateur utilisable, aucune affirmation de livraison WhatsApp automatique, compte rendu de limites et plan de pilote prêt.

## 7. Matrice d'acceptation indispensable

| Cas | Résultat exigé |
| --- | --- |
| Salarié Airtel sans email et numéro vérifié | Activation accompagnée, connexion par identifiant/mot de passe, consultation et téléchargement privé sans message automatique. |
| Plusieurs emails nuls / même matricule dans deux agences | Pas de faux doublon email ; aucun mélange de dossiers ou de comptes. |
| Numéro partagé, existant sur un autre compte ou non prouvé | Activation refusée avec traitement RH ; aucune fusion automatique. |
| Ticket expiré, réémis, rejoué, concurrent ou intercepté après consommation | Refus ; une seule finalisation et aucune session métier anticipée. |
| Erreur réseau Auth après acceptation potentielle | État indéterminé conservé, reprise contrôlée, aucun double compte ni déverrouillage arbitraire. |
| Appels directs à Auth/REST/RPC/Storage pendant activation ou récupération | Impossible de lire ou modifier les données protégées avec une session non autorisée. |
| Reset terminé puis réutilisation d'un ancien JWT encore non expiré | Refus des fiches, PDF, exports et autres données protégées. |
| Responsable d'une autre agence ou salarié visant un autre titulaire | Refus sans fuite de contact, d'état ou de preuve. |
| Agence désactivée, départ, suspension ou multiemplois | Application des règles existantes ; aucune réactivation implicite par import/activation/reset. |
| Import mixte email/manuel | Uniquement les envois email attendus ; aucune tentative payante pour le mode manuel. |
| Ancien login email, invitations, changement vérifié d'email et rôles RH/admin | Non-régression. |
| Changement de mode/contact après revue ou avant reprise d'envoi | Revue invalidée ou envoi annulé selon le cas ; pas de destination périmée. |
| Mot de passe/ticket dans logs, Sentry, query HTTP, stockage navigateur persistant ou export | Aucun secret enregistré ; fragment individuel effacé après lecture, masquage testé. Seules la copie explicite et la conversation individuelle portent le lien. |
| Mobile et réseau d'agence partagé | Formulaires accessibles, collage/gestionnaire utilisables, débit légitime compatible avec les limites configurées. |
| Copie de l'annonce | Aucun montant, PDF, nom, téléphone, identifiant individuel ou secret ; aucune simulation de statut reçu/lu. |

## 8. Livraison future et retour arrière

1. Développer sur une branche `codex/`, en préservant les fichiers locaux d'autres tâches.
2. Vérifier code compatible et migrations en local ; conserver le nouveau parcours désactivé tant que tous les composants ne sont pas prêts.
3. Lors d'une demande de livraison ultérieure, vérifier les identités actuelles : dépôt `heritianaratsimbazafy99-hue/salary`, Supabase `fqdquhhuvdrsreukfwai`, Vercel `prj_Ex1TXT7ocPxHuOQsdeN7QBan7DM4` dans `team_zdhXAoTJKwj6uRtkG48ju3r9`.
4. Avant push, contrôler `previewDeploymentsDisabled`. Respecter la PR, Quality Gate et E2E Gate ; appliquer/journaliser les migrations sur la cible vérifiée et vérifier le commit réellement promu.
5. Activer le pilote explicitement sélectionné ; aucune invitation, remise de ticket ou annonce WhatsApp n'est déclenchée par le simple déploiement.
6. Contrôler les parcours essentiels, nettoyer les comptes de recette et révoquer leurs sessions. Séparer preuves locales, configuration distante et preuve de production.

Retour arrière fonctionnel : fermer les nouvelles activations/imports en mode accompagné, préserver l'accès des comptes déjà activés si sûr, et corriger en avant. **Après création de données sans email, l'ancienne version n'est plus un rollback sûr.** Ne pas remettre `NOT NULL`, supprimer des comptes ou inventer des emails pour rendre l'ancien code compatible. En incident d'authentification, suspendre le parcours concerné avec assistance RH plutôt que contourner les contrôles.

## 9. Organisation et dépendances

Ordre : lot 0 → lot 1 → lots 2/3 → lot 4 → lot 5 → lot 6. Les lots 2 et 3 peuvent être préparés en parallèle après stabilisation des contrats ; le lot 5 peut être préparé indépendamment des écrans Auth après fixation du modèle.

Répartition possible : un agent migrations/RLS, un agent parcours Auth, un agent imports/paie, avec intégration et vérification par l'agent principal. Attribuer les fichiers avant toute écriture concurrente. Un seul propriétaire des migrations appliquées, resets locaux, ports et services E2E. Ne pas paralléliser plusieurs mutations du même compte ou de la même base.

Le chiffrage en jours doit suivre la preuve technique du lot 0 ; ne pas réduire cette évolution à un changement de formulaire. Les facteurs principaux sont les règles d'identité, l'invalidation réelle des sessions et la compatibilité de toute la chaîne d'import avec l'absence d'email.

## 10. Sources techniques consultées et limites

- [Supabase — Password-based Auth](https://supabase.com/docs/guides/auth/passwords) : support natif email/téléphone avec mot de passe ; le mapping d'un identifiant salarié est une conception applicative.
- [Supabase — createUser](https://supabase.com/docs/reference/javascript/auth-admin-createuser) : provisionnement administratif côté serveur ; les confirmations ne remplacent pas une preuve de possession.
- [Supabase — sessions](https://supabase.com/docs/guides/auth/sessions) et [sign out](https://supabase.com/docs/guides/auth/signout) : un JWT émis peut rester valide après révocation ; les accès sensibles nécessitent une vérification effective de session.
- [Supabase — changelog](https://supabase.com/changelog.md) : vérifier les versions réellement utilisées avant intervention, notamment CLI et accès réseau/TLS ; aucun upgrade n'est inclus dans ce plan.
- Guides locaux : `docs/operations/employee-email-change.md`, `docs/operations/employee-identity.md`, `docs/operations/native-payroll-formats.md`, `docs/operations/payroll-retention.md`.

Le plan initial reposait sur l'analyse statique du dépôt et les documentations fournisseurs. La preuve locale du lot 0 est désormais consignée dans [le rapport de faisabilité](../../verification/2026-11-11-assisted-auth-feasibility.md), avec deux écarts explicites : activation du provider téléphone local par un helper Docker sans fournisseur SMS, et validation serveur obligatoire avant `admin.createUser`, qui ne respecte pas le minimum natif de longueur. Le [contrat technique](../../operations/assisted-access-contract.md) décrit les garde-fous retenus. Une preuve locale ne vaut ni validation de la configuration hébergée ni vérification des numéros réels du pilote.

La recette native a aussi mesuré une limite distincte : un appel hostile direct d'ajout d'email peut déclencher une confirmation SMTP avant le refus de sa mutation. Le lien a été testé inutilisable, l'email n'est pas attaché et aucune session n'est créée. La V1 garantit l'absence de messages dans son parcours accompagné autorisé ; elle ne prétend pas supprimer cet effet de l'API native. Le supprimer demanderait de remplacer le circuit d'envoi email global par un hook, avec une recette séparée du parcours historique. Les fournisseurs SMS/WhatsApp restent absents.
