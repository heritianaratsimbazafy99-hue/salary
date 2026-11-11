# Accès salarié accompagné et annonces manuelles

Parcours destiné aux salariés sans email, exclusivement après ouverture du pilote pour leur agence. Il utilise un identifiant stable et un mot de passe choisi par le salarié. Aucun SMS, email ou WhatsApp automatique n'est nécessaire. Les autres rôles et les comptes email existants conservent leur parcours.

## Préparer les dossiers

Dans le dossier salarié, choisir l'accès accompagné et l'information manuelle. Le modèle salariés v2 comporte `matricule`, `nom_complet`, `email`, `requested_access_mode`, `notification_mode` sur une feuille `salaries`. Pour une personne sans email, employer `ASSISTED_PASSWORD`, `MANUAL` et laisser l'email vide. Ne pas inventer d'adresse. Le matricule reste du texte, avec ses zéros initiaux. Un import prépare le dossier ; il n'active pas son accès.

L'ouverture est commandée par `private.assisted_access_settings`, fermée par défaut. Elle exige `enrollment_enabled=true` et l'agence dans `agency_ids`. Il n'existe pas de second flag dans l'environnement. Toute modification distante exige la vérification de la cible et une ouverture de pilote autorisée. La fermeture empêche les nouvelles inscriptions tout en conservant les connexions existantes et l'assistance RH.

## Première activation en présence

1. Ouvrir le dossier de son agence, puis sa page de gestion d'accès. Contrôler identité, emploi courant et possession d'un numéro individuel sur le téléphone déverrouillé. Une capture ou un numéro dicté ne suffit pas. Le numéro WhatsApp peut différer de la SIM : vérifier celui réellement détenu.
2. Saisir le numéro international avec `+`, la méthode, le motif sans donnée sensible et les trois attestations. Les numéros partagés, collisions, comptes email déjà actifs et titulaires multiemplois nécessitent une revue RH ; ne jamais fusionner deux dossiers pour contourner un refus.
3. Préparer le lien individuel, puis utiliser « Copier le lien » ou « Copier le message WhatsApp ». Coller le résultat dans la conversation individuelle du numéro WhatsApp personnel déjà vérifié et envoyer manuellement. Ne jamais utiliser un groupe ou une annonce collective. Le reçu est temporaire ; les nouveaux liens restent valables **10 minutes après émission**, pour un seul usage. Une réémission invalide le précédent. La copie place le secret dans le presse-papiers : ne pas le coller ailleurs ni le conserver dans un export ou un journal. « Copié » ne signifie pas « envoyé ».
4. Le salarié clique sur le lien reçu et saisit uniquement sa phrase de passe personnelle et sa confirmation : aucun code ni identifiant à recopier à cette étape. Le mot de passe comporte au moins 15 caractères, dans la limite native de 72 octets UTF-8 (certains caractères accentués et emoji occupent plusieurs octets). Un secret trop long est refusé, jamais tronqué. Il choisit seul son secret ; l'opérateur ne le demande pas. Collage et gestionnaires sont autorisés. Ouvrir l'aperçu du lien ne l'utilise pas ; seul l'enregistrement du mot de passe le consomme. Après actualisation de la page, rouvrir le lien du message. S'il est expiré ou déjà utilisé, demander un nouveau lien aux RH.
5. Après confirmation, le salarié ouvre `/auth/employee/login`. L'activation n'ouvre pas automatiquement de session. Vérifier avec lui l'accès à son espace, sans consulter ni relever son mot de passe.

Sans numéro personnel prouvable, ne pas poursuivre. Utiliser le circuit RH autorisé de remise de fiche ou un email réellement utilisable. Un contact renseigné dans le dossier privé n'est pas une preuve de possession.

## Récupération et changement de numéro

Le salarié retrouve les consignes à `/auth/employee/recovery`. Le responsable dépose une demande depuis son dossier ; les RH la retrouvent sous « Accès salariés » à `/hr/employees/access-requests`. Seuls les RH autorisés/superadmin peuvent récupérer un accès, changer son téléphone ou traiter un titulaire multiemplois.

Après nouvelle vérification d'identité et de possession, les RH choisissent la récupération ou le changement de numéro et préparent un nouveau lien individuel. Elles le transmettent manuellement dans la conversation WhatsApp du numéro vérifié, selon le même parcours que l'activation. Un nouveau numéro doit faire l'objet de cette vérification avant tout envoi. Cette émission bloque immédiatement l'ancien accès. Le salarié définit son nouveau mot de passe avec le même écran d'activation. UUID, fiches et identifiant stable sont conservés ; un emploi suspendu ou terminé ne redevient pas actif.

En résultat incertain, le compte reste bloqué. L'action « Vérifier le résultat Auth » relit les preuves de l'opération. Elle ne rejoue pas la création et ne permet pas de forcer un succès. Si elle établit sous verrou qu'aucune mutation Auth n'a eu lieu, elle clôture cette tentative sans activer le compte : les RH peuvent alors préparer un nouveau ticket. Un délai écoulé seul ne suffit pas. Si une preuve partielle maintient l'incertitude, escalader au support technique avec les références internes de tentative, sans mot de passe, ticket, capture ou téléphone complet. Ne pas modifier manuellement les états SQL ou supprimer/recréer le titulaire. L'ajout d'un premier email et la conversion d'un compte email actif ne sont pas des raccourcis de récupération en V1.

## Publier et informer

Importer la paie déjà validée, contrôler puis publier normalement. Un salarié connu sans email est rapproché par agence/matricule ; un inconnu doit d'abord avoir son dossier préparé. Une fiche peut être publiée avant l'activation, mais reste privée.

Le rapport sépare fiches, emails et personnes à informer manuellement. « Copier l'annonce » copie uniquement un texte générique avec l'URL de connexion. Le responsable l'envoie lui-même sur le canal déjà autorisé. Aucun nom, montant, PDF, téléphone, identifiant, ticket ou mot de passe ne doit y être ajouté. « Copié » n'est pas « envoyé », « reçu » ou « lu ».

## Préparer puis mesurer le pilote

Avant l'ouverture réelle, valider le commit livré, les migrations, l'activation hébergée du provider téléphone sans fournisseur SMS, l'absence de voies d'envoi et les protections contre les essais directs. Le helper Docker local ne configure pas le projet hébergé. Conserver la configuration email historique.

Choisir avec les RH 10–20 personnes admissibles, hors dépôt : identité confirmée, numéro personnel, agence active, absence de collision et disponibilité pour une assistance. Ne pas convertir collectivement les comptes email existants. Prévoir un référent agence et un référent RH.

Suivre des comptes agrégés sans secret : dossiers préparés, tickets remis, activations réussies, connexions autonomes, consultations réussies, demandes RH, blocages et temps d'assistance. Documenter les échecs et leurs résolutions avant extension à 300. Les observations humaines ne sont pas remplacées par des tests synthétiques.

En incident, fermer les nouveaux enrôlements et assister les comptes concernés. Après création de dossiers sans email, restaurer l'ancien code seul n'est pas sûr : garder la compatibilité nullable et corriger en avant. Ne pas rétablir `NOT NULL`, inventer des emails ou effacer des comptes.

Contrat et preuves : [registre et RPC](assisted-access-contract.md), [preuve locale](../verification/2026-11-11-assisted-auth-feasibility.md), [plan complet](../superpowers/plans/2026-11-11-airtel-password-access-manual-whatsapp.md), [volumes](capacity-airtel-huawei.md).
