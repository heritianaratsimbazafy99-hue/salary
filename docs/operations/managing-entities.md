# Entités gestionnaires (Groupe TRIO)

TrioPay est la plateforme avec laquelle le Groupe TRIO gère la paie de plusieurs sociétés clientes (ce n'est pas la paie du groupe lui-même). Chaque agence (société cliente, table `public.agencies`) est gérée par une entité du groupe : **Madajob** ou **Smilebox**. Décision RH du 1er décembre 2026 : Huawei est géré par Madajob, Airtel par Smilebox.

## Ce que l'attribution change

L'attribution est purement d'habillage et de formulation. Elle ne modifie aucun droit d'accès : les politiques RLS sont inchangées.

| Surface | Effet |
| --- | --- |
| Espaces salarié, manager d'agence, manager RH, client, guide | Palette et logo de l'entité (`data-brand` posé par les layouts de segment via `BrandBoundary`) |
| Fiche de paie à l'écran | Ligne « Fiche émise par … », palette de l'entité de l'agence de la fiche |
| PDF | Bandeau à la couleur de l'entité, nom de l'entité et « Groupe TRIO » |
| Emails aux salariés | Nom d'expéditeur, bandeau et mention de l'entité |
| Site public, connexion, administration RH centrale | Identité Groupe TRIO |

Un utilisateur rattaché à des agences d'entités différentes, ou à aucune agence (RH centrale, super administrateur), voit l'identité Groupe TRIO. Chaque fiche conserve toutefois l'entité de sa propre agence.

## Attribuer une entité

RH centrale ou super administrateur : **Agences** (`/hr/agencies`) → champ « Entité gestionnaire » à la création et sur chaque agence. La modification est journalisée (`agency.updated`, métadonnées `previous_managing_entity` et `managing_entity`).

## Modèle

- Type `public.managing_entity` (`madajob`, `smilebox`) et colonne `agencies.managing_entity`, `madajob` par défaut : toutes les agences existantes étaient gérées par Madajob.
- La migration `20261201150000_agency_managing_entity.sql` passe en `smilebox` les agences dont le nom ou le code contient « airtel ». Vérifier le résultat sur `/hr/agencies` après application et corriger à la main si une agence est nommée autrement.
- `public.admin_save_agency(…, p_managing_entity)` : variante à six arguments. La variante à cinq arguments est conservée pour que la version de l'application déployée avant la migration continue de fonctionner ; elle ne touche jamais à l'entité.
- `public.current_brand_entities()` (`security definer`) : renvoie à l'utilisateur connecté l'entité de ses propres agences, sans nom ni code d'agence. `is_current` distingue les rattachements actifs des anciens : l'interface se thème sur les rattachements actifs, les anciens ne servent qu'à habiller les fiches déjà émises.
- Source unique côté application : `src/lib/brand/brand.ts` (nom du produit, entités, couleurs). Les thèmes CSS sont dans `src/app/globals.css` (`[data-brand="…"]`).

## Ordre de livraison

Appliquer la migration **avant** de promouvoir l'application : la nouvelle version lit `agencies.managing_entity` et appelle la variante à six arguments. L'ancienne version reste compatible avec le schéma migré.

### Emails : précautions de transition

- L'adresse d'expédition reste celle de `RESEND_FROM_EMAIL` ; seul le nom affiché est remplacé (« Smilebox · TrioPay », « Madajob · TrioPay », « TrioPay »). Le nom affiché configuré dans la variable n'a plus d'effet.
- Le rendu des messages change (bandeau, signature). Les notifications de paie déjà remises au fournisseur ne sont jamais renvoyées : leur journal les protège indépendamment du rendu.
- Invitations d'agence (`agency_invitation_jobs`, cron toutes les 15 minutes) : une tâche tentée avant la livraison et encore `FAILED` ou `SENDING` sera rejouée avec le nouveau rendu sous la même clé d'idempotence. Si le fournisseur détient déjà cette clé, il refuse : aucun doublon, mais la tâche peut rester en échec alors que l'email est parti. Livrer de préférence quand aucune tâche n'est dans ces états, sinon réinviter à la main.
- Après la livraison, envoyer un message de recette par entité et vérifier son classement (boîte de réception ou spam) : voir `docs/operations/email-deliverability.md`.

## Limites connues

- L'entité est lue au moment de l'affichage. Réattribuer une agence rhabille aussi ses fiches déjà publiées (conservation : un an).
- Le message d'accès accompagné copié par l'opérateur et les synthèses RH internes restent à l'identité du groupe.
- L’espace et les fiches utilisent les logos locaux `public/madajob-logo.png` et `public/brand/smilebox.png`, y compris en impression et dans les PDF mixtes. Les invitations valides prennent l’identité de leur agence. Les emails restent autonomes, avec nom, signature et couleurs de l’entité sans image distante.
- Ajouter une entité : valeur d'enum, entrée dans `ENTITY_BRANDS`, bloc `[data-brand]` dans `globals.css`, pictogramme dans `BrandMark`.

## Vérification locale

Après `supabase db reset --local` : `scripts/tests/agency-managing-entity.sql` (défaut, enregistrement, audit, droits d'exécution, portée de `current_brand_entities`). Les agences du jeu de données local sont toutes Madajob ; passer une agence en Smilebox depuis `/hr/agencies` pour voir l'autre thème.
