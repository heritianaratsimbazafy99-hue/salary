# Preuve locale d’authentification accompagnée — 11 novembre 2026

Décision : faisabilité native confirmée pour téléphone réel + mot de passe, sans email ni fournisseur de messagerie. Deux écarts doivent être traités explicitement : le CLI désactive le provider téléphone sans fournisseur SMS ; `admin.createUser` ignore le minimum de longueur contrairement aux mises à jour.

## Environnement et méthode

Projet local `salary-platform`, API `http://127.0.0.1:55421`, DB `55422`. CLI installé 2.109.1, GoTrue v2.192.0, supabase-js 2.108.2, SSR 0.12.0. Aucun upgrade, reset, appel de production ou changement de migration. Services relancés avec conservation des volumes. Comptes fictifs créés puis supprimés dans `finally` ; mots de passe aléatoires et clés extraites de `supabase status -o json` restent en mémoire. Le script ne lit aucun fichier `.env`.

Commande de reproduction : `node scripts/tests/assisted-auth-feasibility.mjs` dans un accès local Docker autorisé. Il refuse toute URL différente de l’API locale ci-dessus. Le script nécessite le provider téléphone effectivement activé, en plus de `minimum_password_length=15` et confirmations téléphone. Les sorties ne contiennent que noms des contrôles, codes d’erreurs et booléens.

Configuration conservée : signup global interdit ; confirmations email et double confirmation inchangées ; minimum15 ; demande d’activation téléphone et confirmations téléphone ; aucun provider SMS configuré.

**Limite CLI :** `auth.sms.enable_signup=true` ne suffit pas sans fournisseur. Le CLI affiche « no SMS provider is enabled. Disabling phone login » et force `GOTRUE_EXTERNAL_PHONE_ENABLED=false`. Pour isoler la faisabilité GoTrue, le conteneur Auth local a été recréé avec sa configuration identique sauf `GOTRUE_EXTERNAL_PHONE_ENABLED=true` ; l’original arrêté a été conservé sous `supabase_auth_salary-platform_original`. Aucun provider fictif ni identifiant de fournisseur n’a été configuré. Ce changement Docker local doit être explicitement conservé pendant la recette ou restauré ; un `supabase stop/start` ordinaire réintroduit la limitation CLI.

Source CLI inspectée : [start.handler.ts](https://github.com/supabase/cli/blob/develop/apps/cli/src/commands/start/start.handler.ts) et `resolveAuthSms` désactivent le provider sans l’un des cinq fournisseurs ; le hook SMS n’évite pas cette branche. La configuration hébergée expose séparément [external_phone_enabled](https://supabase.com/docs/reference/api/v1-update-auth-service-config). Son usage distant et la compatibilité hébergée ne sont pas prouvés par cette recette locale.

## Résultats observés

| Contrôle | Résultat |
| --- | --- |
| Compte sans email, UUID préalloué et nonce `app_metadata.assisted_access_attempt_id` | UUID et nonce conservés par `createUser` |
| Téléphone non confirmé, mot de passe correct | `phone_not_confirmed` 400 |
| Confirmation administrative après preuve humaine simulée | Connexion téléphone/mot de passe réussie |
| Auto-inscription directe | `signup_disabled` 422 |
| OTP téléphone / WhatsApp | 500 fournisseur absent / `validation_failed` 400 ; aucun message possible via fournisseur configuré |
| Changement direct de téléphone utilisateur | 500 faute de fournisseur ; aucune preuve de possession créée |
| Mot de passe court via `admin.createUser` | **Accepté malgré minimum15 : validation serveur obligatoire avant cet appel privilégié** |
| Mot de passe court via `admin.updateUserById` et `auth.updateUser` | `weak_password` 422 |
| Récupération administrative mot de passe + nouveau téléphone confirmé + nonce | Succès sur le même UUID, nonce de récupération renvoyé |
| Ancien mot de passe après récupération | `invalid_credentials` 400 |
| Nouveau numéro et nouveau mot de passe | Connexion réussie, même UUID |
| Client SSR propre, `setAll` de cookies | Cookies de session produits |
| Révocation globale d’une session fraîche | Acceptée ; ligne `auth.sessions` de l’ancienne session absente |
| Ancien JWT encore non expiré après révocation | `getUser` refuse mais `getClaims` accepte : signature et expiration seules ne suffisent pas |
| Boîte Mailpit | Nombre de messages inchangé |
| Nettoyage | Compte de test supprimé, sessions supprimées par cascade |

Le script vérifie le nonce de création et celui de récupération ; la réconciliation doit relire `auth.users.raw_app_meta_data` depuis une fonction privée autorisée et comparer la tentative courante. La simple présence d’un compte ou d’un hash de mot de passe ne prouve pas que la dernière mutation a abouti.

## Contrats pour la suite

Tous les lecteurs sensibles, y compris service_role, doivent vérifier l’état métier, la session `auth.sessions.id` du JWT, sa date/version d’autorisation et le téléphone actuel de `auth.users` contre le contact privé vérifié. Ils ne doivent pas lire le seul téléphone du JWT ni accepter un nonce depuis user_metadata. Les anciens JWT doivent rester refusés après réactivation.

Le wrapper serveur valide au moins15 caractères avant toute création administrative ; Supabase impose aussi ce minimum aux changements directs testés. Le parcours ne doit pas considérer une confirmation administrative comme un OTP reçu. Les routes d’envoi doivent rester sans fournisseur et, en hébergé, être empêchées par une configuration vérifiée ou hook de refus explicite. Les erreurs500 actuelles prouvent absence de livraison locale, pas un contrat UX à exposer au salarié.

Restent à vérifier dans les lots suivants : gardes métier et RLS, équivalence des chemins service_role, sessions pendant récupération, atomicité/réconciliation réseau, parcours complets Next.js et navigateur mobile, non-régression email, et configuration Auth hébergée avant toute activation. Cette preuve SSR teste la sérialisation des cookies du SDK, pas un parcours navigateur complet. Aucune affirmation de SMS ou WhatsApp livré ; aucune donnée réelle du pilote n’a été utilisée.

Sources consultées : [mots de passe](https://supabase.com/docs/guides/auth/passwords), [createUser](https://supabase.com/docs/reference/javascript/auth-admin-createuser), [updateUserById](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid), [configuration CLI](https://supabase.com/docs/guides/local-development/cli/config), [changelog](https://supabase.com/changelog.md). Le changelog CLIv3 consulté n’a déclenché aucun upgrade implicite.

## Helper reproductible pour recette locale et CI

Après `supabase start` et, le cas échéant, le reset local, exécuter :

```sh
node scripts/operations/enable-local-phone-auth.mjs --local-only
```

Ce helper contourne uniquement le downgrade CLI en recréant le conteneur Auth avec `GOTRUE_EXTERNAL_PHONE_ENABLED=true`. Il conserve les autres variables, HostConfig (montages inclus), configuration réseau et alias, sans afficher leur contenu. Il vérifie le label de projet `salary-platform`, l’hôte DB local exact et l’interdiction globale de signup. Il utilise exclusivement `/var/run/docker.sock`, sans appel HTTP distant, fichier de secrets, provider SMS ou modification de volume. L’appel répété est sans effet si téléphone est déjà activé.

L’original arrêté est conservé sous `supabase_auth_salary-platform_original`. Pour restaurer avant un cycle `supabase stop/start`, utiliser :

```sh
node scripts/operations/enable-local-phone-auth.mjs --local-only --restore
```

La restauration supprime seulement le conteneur de remplacement (aucune suppression de volume), renomme et démarre l’original. Un échec de création/démarrage du remplacement déclenche la restauration ; une erreur Docker pendant cette restauration reste une intervention locale à diagnostiquer. Exécuter de nouveau le helper après un nouveau démarrage/reset qui aurait recréé Auth. Il ne gère aucun service E2E concurrent : le propriétaire unique des services doit l’exécuter.

Vérification initiale du helper : `node --check` réussi ; cinq scénarios avec API Docker entièrement simulée ont validé activation, idempotence, refus d’un autre projet, restauration sur échec et restauration explicite sans suppression de volumes. Lors de la recette intégrée, le helper a ensuite été réellement exécuté sur Docker : restauration de l'original, reconstruction de la base locale puis réactivation du provider, avant les suites SQL et la preuve native. Voir le [compte rendu final](2026-11-11-assisted-access-implementation.md). Ces résultats locaux ne prouvent pas la configuration hébergée ou de production.
