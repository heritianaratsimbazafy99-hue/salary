# Contrat technique — accès salarié accompagné

Cette évolution utilise Supabase Auth téléphone et mot de passe. Les profils administratifs et le parcours email restent distincts. Aucun email fictif, SMS, envoi WhatsApp automatique ni mot de passe temporaire n'est créé. Un lien individuel peut être copié par l'opérateur puis envoyé manuellement dans la conversation WhatsApp du numéro personnel déjà vérifié.

## Source de vérité et limites

`profiles.auth_mode` vaut `EMAIL_LINK` (défaut) ou `ASSISTED_PASSWORD`, exclusivement pour `role=employee`. L'email peut être nul seulement dans ce second cas. Le souhait d'un dossier (`employees.requested_access_mode`) et son information (`employees.notification_mode`) ne changent jamais seuls le titulaire global.

Le pilote est fermé par défaut : `private.assisted_access_settings` contient `enrollment_enabled=false` et une liste vide `agency_ids`. L'ouverture exige un booléen vrai et l'UUID de l'agence dans cette liste. Fermer les inscriptions ne bloque ni les connexions déjà activées ni les récupérations RH. Le serveur lit `assisted_access_enrollment_enabled` pour présenter les actions; les RPC de création/import et émission appliquent également cette décision. Aucune ouverture de pilote en production n'est comprise dans la migration.

Les données d'accès, preuves, tickets et tentatives sont dans `private`, sans privilèges directs pour les rôles API, y compris `service_role`. Les coordonnées de contact RH ne constituent pas une preuve. L'opérateur atteste identité et possession individuelle; aucune pièce ou capture n'est enregistrée. Le numéro est normalisé E.164, globalement unique par titulaire. Auth stocke parfois le numéro sans `+`; l'invariant compare les formes normalisées.

## RPC serveur

Tous les RPC ci-dessous sont réservés à `service_role`. L'acteur est issu de la session vérifiée, jamais du formulaire. Les fonctions relisent son rôle, l'agence active et son rattachement. Les erreurs publiques doivent être génériques.

| RPC et arguments nommés | Retour JSON / scalaire |
| --- | --- |
| `assisted_access_enrollment_enabled(p_actor_id uuid,p_agency_id uuid)` | booléen, lecture contrôlée de l'ouverture |
| `assisted_access_issue(p_actor_id uuid,p_employee_id uuid,p_phone text,p_verification_method text,p_reason text,p_purpose text='ACTIVATION')` | `{login_identifier,ticket,expires_at,revision}` |
| `assisted_access_reserve(p_login_identifier text,p_ticket_hash text)` | `{attempt_id,auth_user_id,phone,profile_id,revision,is_new_user}` ou `null` |
| `assisted_access_finish(p_attempt_id uuid,p_outcome text)` | booléen, vrai uniquement pour une finalisation prouvée |
| `assisted_access_reconcile(p_actor_id uuid,p_attempt_id uuid)` | booléen, inspection RH des preuves Auth effectives |
| `assisted_access_status(p_actor_id uuid,p_employee_id uuid)` | `{login_identifier,state,masked_phone,revision,pending_attempt_id}` ou `{state:'NOT_ENROLLED'}` |
| `assisted_access_login_target(p_login_identifier text)` | `{auth_user_id,phone,profile_id}` ou `null`, serveur uniquement |
| `assisted_access_session_allowed(p_auth_user_id uuid,p_session_id uuid)` | booléen; arguments extraits d'un JWT cryptographiquement vérifié |
| `assisted_access_rate_limit(p_identifier_hash text,p_ip_hash text,p_action text)` | `{allowed,retry_after_seconds}`; action `LOGIN` ou `TICKET` |
| `assisted_access_request_recovery(p_actor_id uuid,p_employee_id uuid,p_reason text)` | UUID de demande |
| `assisted_access_recovery_requests(p_actor_id uuid)` | tableau `{id,employee_id,employee_name,matricule,agency_id,agency_name,requested_by,reason,status,created_at,resolved_at}` |

Le responsable peut émettre `ACTIVATION` pour un emploi unique de son agence et signaler une récupération. Les finalités `RECOVERY`, `PHONE_CHANGE`, les comptes multiemplois et les réconciliations sont réservés RH/superadmin. Aucun rôle administratif n'est admissible comme cible. Un emploi inactif, non courant ou une agence inactive refuse l'émission/finalisation; aucune récupération ne réactive ces états.

L'identifiant stable est `MP-` suivi de 16 chiffres hexadécimaux majuscules; la connexion accepte minuscules et espaces de bord. Le ticket est 32 octets aléatoires (256 bits), encodés en 64 caractères hexadécimaux. Il est remis via un lien individuel `/auth/employee/activate#identifier=…&ticket=…` : le salarié ne le recopie jamais. Le serveur envoie uniquement son SHA-256 hexadécimal à `reserve`. Les nouveaux tickets expirent après **10 minutes**. Une réémission révoque le précédent; une réservation le consomme sous verrou.

Le secret est dans le fragment, jamais dans le chemin ou la query HTTP. Le navigateur retire le fragment de l'entrée courante de l'historique après lecture et conserve les données seulement en mémoire, sans cookie, localStorage ni sessionStorage. Un GET, un aperçu WhatsApp ou l'ouverture du formulaire ne réserve rien : seule la soumission explicite d'un mot de passe valide déclenche `reserve`. Une actualisation nécessite de rouvrir le lien original. Les pages d'authentification salarié portent `Referrer-Policy: no-referrer`; les URL à fragment, champs et traces Sentry sont filtrés, même avant leur effacement côté client.

La copie est une action explicite de l'opérateur; elle place volontairement le lien secret dans le presse-papiers du système. L'opérateur l'envoie uniquement dans la conversation individuelle du numéro vérifié, jamais dans un groupe, une annonce collective, un export ou un journal. Le lien reste visible dans cette conversation et peut donner accès à son détenteur tant qu'il n'a pas expiré ou été consommé. L'usage unique et l'expiration ne remplacent pas la vérification du destinataire. Aucun statut d'envoi, de livraison ou de lecture n'est déduit de la copie. Cette décision du propriétaire remplace l'ancienne remise manuelle du ticket brut et l'interdiction précédente de lien individuel WhatsApp.

Les erreurs de conflit sont `PT409`, les refus `42501`, la collision privée de téléphone `23505`, et les arguments malformés `22023`. Elles ne doivent pas révéler si un titulaire, numéro ou identifiant existe.

## Séquence Auth et reprise

1. `issue` crée si nécessaire un profil salarié, sans lien Auth, et préalloue un UUID Auth dans le registre. Le contact privé est vérifié et les anciennes sessions sont supprimées.
2. `reserve` renvoie cet UUID, consomme le ticket et crée une tentative `RUNNING`. Le registre passe à `CONFIGURING`; aucune session n'autorise encore les données.
3. Le serveur appelle **une fois** `auth.admin.createUser({id,phone,phone_confirm:true,password,app_metadata:{assisted_access_attempt_id:attempt_id}})` ou `updateUserById` avec téléphone, confirmation, mot de passe et le même marqueur. Le mot de passe est validé côté serveur (15 caractères Unicode minimum, 72 octets UTF-8 maximum) avant toute réservation. GoTrue v2.192.0 compte son minimum en octets et sa création administrative ne l'impose pas : la validation serveur est donc indispensable. La clé administrative reste privée ; les changements publics directs sont aussi bloqués par le registre pour ce mode.
4. `finish(...,'SUCCEEDED')` relit `auth.users` : UUID attendu, téléphone confirmé identique, mot de passe présent et marqueur `raw_app_meta_data.assisted_access_attempt_id` égal à la tentative courante. GoTrue peut insérer le compte, enregistrer ses métadonnées et le confirmer en plusieurs instructions dans une même transaction native. Le trigger enregistre uniquement l'identifiant de transaction `xid8` lors du changement du hash et lors de l'écriture du marqueur; la finalisation exige cette paire identique et non nulle. Un marqueur écrit sans modification effective du mot de passe dans la même transaction est refusé. Un trigger de contrainte différé vérifie aussi ces preuves et le marqueur final à la fin de la transaction native : une ancienne requête réécrivant le hash avec un marqueur resté inchangé est annulée, même si GoTrue enregistre le hash avant les métadonnées. Aucun hash de mot de passe n'est copié dans le registre. `user_metadata` n'entre jamais dans une décision.
5. La finalisation lie le profil Auth, supprime toutes les sessions de configuration, avance le seuil de session et active le registre. La page d'activation n'ouvre pas de session; l'utilisateur se connecte ensuite normalement.

`FAILED` est réservé à un échec Auth définitivement non appliqué. Un timeout, une rupture réseau, une preuve absente ou un résultat ambigu produit `INDETERMINATE`, registre bloqué. Aucune nouvelle mutation Auth ni nouveau ticket n'est autorisé tant que cette tentative n'est pas réconciliée. La réconciliation RH inspecte les preuves et ne reçoit jamais un booléen de succès arbitraire. Sous verrou du compte puis de la tentative, une absence des deux identifiants de transaction et du marqueur natif attendu prouve qu'aucune mutation n'a été enregistrée : la tentative est clôturée `FAILED`, le compte reste `BLOCKED`, l'événement est audité et un nouveau ticket peut être émis. Le trigger Auth prend le même verrou de tentative; une requête tardive attend puis voit l'état fermé ou le marqueur périmé et échoue. Toute preuve partielle maintient `INDETERMINATE`; un simple délai écoulé ne suffit jamais à clore la tentative. Un ancien retour réseau ne peut pas finaliser une nouvelle révision. En présence persistante de preuves partielles, une intervention technique documentée est nécessaire; il ne faut pas forcer l'état `ACTIVE`. Le booléen faux de `reconcile` se distingue via `status`: `pending_attempt_id=null` avec `BLOCKED` indique une clôture sans mutation; une tentative encore présente exige une investigation.

Pendant le staging natif, un numéro non confirmé reste admissible uniquement si une tentative de configuration courante existe; un changement de numéro peut aussi garder l'ancien téléphone dans une instruction intermédiaire de la transaction native. La garde différée exige toujours le numéro vérifié final et confirmé au commit, pour toute écriture Auth, même sans changement du hash. Hors tentative configurante, un téléphone divergent est refusé immédiatement. Aucune finalisation ni session métier n'est autorisée sans confirmation native.

Le compte Auth accompagné conserve `email` et `email_change` vides : le trigger refuse tout ajout de boîte mail ou demande de changement, afin qu'un lien email ne crée pas un accès alternatif survivant à une récupération RH. L'email métier facultatif du dossier reste distinct.

Le changement natif direct de numéro ou mot de passe est refusé pour ce mode; le parcours V1 passe par RH. Cela évite de changer le téléphone sans preuve ou de réutiliser un ancien marqueur. Une évolution GoTrue réécrivant le hash à la connexion devra être éprouvée avant mise à jour : le trigger bloque aussi un rehash hors tentative assistée.

## Sessions et autorisations

Un JWT valide ne suffit pas. Pour un compte assisté, la garde exige un registre `ACTIVE`, un profil salarié actif, un téléphone natif conforme et confirmé, un emploi actif dans une agence active, ainsi qu'un `session_id` encore présent dans `auth.sessions`, appartenant au titulaire et créé après `sessions_valid_after`.

Une politique restrictive sur chaque table publique avec RLS et sur `storage.objects` applique la garde, y compris aux politiques anciennes fondées directement sur `auth.uid()`. `current_profile_id()` l'applique également aux RPC qui dérivent l'acteur. Les routes utilisant le service doivent d'abord charger l'acteur via le client session soumis à RLS, ou appeler explicitement `assisted_access_session_allowed` avec le sujet et le `session_id` vérifiés. Un client de service ne doit jamais recevoir une session salarié.

`issue` et `finish` suppriment les sessions natives pour révoquer les refresh tokens. Le seuil durable rejette les anciens JWT même après réactivation, y compris si une ancienne ligne de session réapparaissait. Les nouvelles tables exposées ajoutées ultérieurement doivent recevoir la politique restrictive; le test SQL détecte leur omission.

La résolution du téléphone et la réservation suivent la limitation persistante : 5 tentatives par identifiant et action, 100 par IP et action, par fenêtre fixe de 15 minutes. Seuls les HMAC/empreintes des clés sont persistés, supprimés après un jour. Toutes les tentatives comptent; l'UI ne doit pas annoncer un verrouillage permanent. Les tickets, tentatives et demandes sont purgés après 12 mois, par lots quotidiens bornés; cette purge ne change jamais l'état d'accès. Les clés de limitation sont purgées après 24 heures par le même job et à l'usage. Les protections natives Auth restent nécessaires contre les appels directs.

## Vérification locale

`scripts/tests/assisted-access.sql` s'exécute sur PostgreSQL local exclusivement et annule toutes ses fixtures. Il couvre permissions privées, ouverture du pilote, agence étrangère, collisions, expiration/réémission/rejeu, preuve atomique, réconciliation, récupération, seuil de session après réactivation, accès RLS direct et quotas. La faisabilité des API GoTrue, les formulaires et la qualité du mot de passe nécessitent aussi les tests natifs et E2E; le test SQL ne prétend pas les remplacer.

`node scripts/tests/assisted-auth-registry.mjs` reproduit la preuve native locale (activation, fermeture sans mutation, requête tardive, réconciliation après commit, email alternatif refusé avec confirmation native inutilisable, RLS, récupération, changement réel de téléphone avec conservation des UUID et course mutation/réconciliation). Le script refuse toute API autre que `127.0.0.1:55421`, prend ses clés dans `supabase status`, puis restaure ses fixtures et les réglages du pilote. Ne pas le paralléliser avec un autre propriétaire DB.

Limite GoTrue vérifiée : un appel direct hostile `updateUser({email})` envoie une confirmation SMTP avant l'écriture DB que le trigger refuse. L'adresse et `email_change` ne sont pas persistés; le lien est refusé et ne crée aucune session. Le parcours applicatif accompagné n'effectue jamais cet appel et n'envoie aucun email. Supprimer aussi cet effet natif demanderait de remplacer le circuit SMTP par un Send Email Hook, hors V1; les confirmations des comptes email restent inchangées. Le test natif mesure ce message, prouve son inutilisabilité et le supprime uniquement de sa boîte de test.
