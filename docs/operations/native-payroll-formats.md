# Imports de paie Airtel et Huawei

L’application diffuse les montants d’une paie déjà validée. Elle lit les résultats enregistrés dans Excel ; elle ne recalcule ni les formules du classeur ni les règles fiscales.

## Formats reconnus

| Format | Feuille principale | Identité | Brut | Net à payer |
| --- | --- | --- | --- | --- |
| Standard | `payroll` | `employee_id`, `email` | `gross_amount` | `net_amount` |
| Airtel | `Recap global` ou `Salaire [mois] Airtel` (mois français, espaces et casse tolérés) | `Matricule`, `Name` | `Salaire Brut` | `Salaire Net` |
| Huawei | Une seule feuille contenant les en-têtes de paie Huawei | `ID`, `HRMS OFFICAL NAME` | `Total of Gross Salary` | `NP2` |

Les extensions `.xlsx` et `.xls` binaire sont acceptées. Limites : 4 Mo, 2 000 lignes utiles, 128 colonnes utiles sur la feuille principale. Les formats Airtel et Huawei acceptent leurs en-têtes dans les 20 premières lignes. Les onglets de récapitulatif, de congés, de commissions et autres annexes ne sont pas cumulés à la paie principale. Les lignes de totaux sans identité ne créent pas de fiche.

Les montants des cellules sont conservés sans arrondi à l’import. Les formules doivent avoir un résultat enregistré : une erreur Excel ou une formule sans valeur entraîne une erreur de ligne. Recalculer puis enregistrer le classeur dans Excel avant de le réimporter. Les numéros d’erreur correspondent aux vraies lignes de la feuille source, y compris après des titres ou lignes vides.

## Destinataires et période

Pour les formats natifs sans email, le matricule est recherché exclusivement dans les dossiers salariés de l’agence de l’import. La normalisation habituelle conserve les espaces intérieurs et les zéros des identifiants textuels ; elle supprime les espaces aux extrémités et uniformise la casse ASCII. Aucun rapprochement par nom et aucune adresse inventée.

Un matricule inconnu sans email est refusé. Créer ou compléter le dossier RH dans la bonne agence, ou ajouter une colonne `email` à la feuille principale pour le circuit existant de création/invitation. Un matricule absent doit être complété dans le fichier. Les doublons, salariés désactivés et contradictions matricule/email sont signalés.

Dans le parcours accompagné, un dossier connu par agence/matricule peut conserver un email vide avec `requested_access_mode=ASSISTED_PASSWORD` et `notification_mode=MANUAL`. Cela vaut aussi pour le format standard. L'absence d'email dans le fichier n'efface pas un email métier déjà renseigné. Un email fourni mais contradictoire reste une erreur. L'import du personnel v2 (feuille `salaries`, distincte du classeur de paie) ajoute `requested_access_mode` et `notification_mode` aux trois colonnes historiques ; le modèle v1 reste accepté.

Sélectionner la période lors de l’import. Les lignes natives héritent de cette période. Une feuille Airtel mensuelle comme `SALAIRE NOVEMBRE AIRTEL` et une feuille Huawei nommée par un mois anglais (avec année facultative) doivent correspondre au mois sélectionné. En l’absence d’année dans la feuille, vérifier l’année choisie avant publication. Le nom du fichier ne fixe pas la période. Un classeur qui contient à la fois `Recap global` et une feuille Airtel mensuelle est refusé pour éviter une sélection ambiguë.

Après import, vérifier le rapport, les lignes valides et la liste des destinataires, puis confirmer la publication. C’est la publication qui rend les fiches visibles dans les espaces salariés et déclenche les notifications du circuit existant. L’upload seul ne publie rien. Les lignes invalides ne sont pas distribuées.

Le rapport distingue les fiches publiées, les emails acceptés/échoués et les salariés à informer manuellement. Le mode manuel ne provisionne pas d'accès Auth et n'envoie aucun message. L'accès doit être préparé séparément selon le [guide d'accès accompagné](assisted-employee-access.md). Le bouton de copie produit une annonce générique à transmettre par l'opérateur ; aucune réception WhatsApp n'est attestée. Les notifications historiques sans rattachement à l'import ne sont pas attribuables dans les nouveaux compteurs email par import.

## Huawei — 13ᵉ mois après un stage

**Si la personne a un dossier actif dans la même agence**, conservez la colonne `ID` et ajoutez une colonne `Matricule actuel` à la feuille mensuelle. Saisissez le matricule confirmé par les RH au format texte pour conserver les zéros initiaux. Laissez cette colonne vide pour les autres salariés. Réimportez le fichier et vérifiez les destinataires avant publication.

Le dossier de destination doit être actif dans la même agence. Son nom doit correspondre à `HRMS OFFICAL NAME` après normalisation des espaces et de la casse. Un nom seul ne sélectionne jamais un dossier. Un ID d’origine déjà attribué à un autre dossier, un email contradictoire, un matricule actuel inconnu ou un doublon bloquent la ligne. Aucune correspondance permanente ni nouveau compte n’est créé par ce rapprochement.

**Si la personne a quitté l’agence**, recherchez son dossier dans les archives des départs. S’il manque, utilisez « Ajouter un ancien collaborateur » depuis le rapport d’import ou la liste des salariés. Pour ce nouveau dossier hors effectif, conservez l’ancien matricule dans `ID`, vérifiez le nom et laissez `Matricule actuel` et `email` vides. Un matricule attribué par un autre employeur ne convient pas. Réimportez le classeur, faites valider les lignes de départ par les RH puis publiez. La fiche est disponible dans l’export des fiches publiées. Organisez sa remise individuelle avec les RH, sans envoyer de lien de connexion.

Si une personne apparaît sur une ligne de stage et une ligne de salarié, les deux lignes visant son matricule sont refusées. Faites valider par la paie une ligne unique avec le prorata déjà inclus dans les montants définitifs. La rubrique `13th month` apparaît sur la fiche sans être ajoutée à nouveau à `NP2`. La colonne de rapprochement ne figure pas sur la fiche.

## Rubriques et retenues

- Airtel : les retenues affichées totalisent `CNAPS 1%`, `OSTIE 1%`, `IRSA` et `Déduction avance`. Les abattements et ajouts nets restent des rubriques distinctes ; `Préavis à déduire` est informatif car déjà intégré au brut source.
- Huawei : elles totalisent `CNaPS Employee 1%`, `OSTIE Employee 1%`, `Individual Income tax IRSA`, `Cash advance` et l’éventuelle régularisation `Total PO amount before TAX (...)`. Les cotisations employeur restent informatives. `NP2` est le net final incluant l’allocation familiale ; `Net pay` est conservé comme information intermédiaire.
- Le total des retenues n’est pas déduit de `brut - net`, car les deux formats peuvent contenir des ajouts nets. Les jours, heures, taux, salaires de référence et sous-totaux sont des informations textuelles, sans être ajoutés aux gains. Les rubriques monétaires reconnues sont reprises comme éléments de paie. Une rubrique nouvelle reste informative : faire vérifier son interprétation avant de s’appuyer sur elle comme gain ou retenue.
- Les coordonnées de paiement, `DEP Source` et les frais de transfert Airtel sont exclus des rubriques du salarié. Le net diffusé est toujours `Salaire Net`, même si le montant transféré diffère. Les colonnes `Frais d'envoi` et `Frais de retrait` peuvent être répétées dans la section de paiement Airtel. Les erreurs Excel restent contrôlées sur chaque exemplaire. Tout autre en-tête dupliqué bloque l’import.

## Maintenance

Lecteur : `src/lib/payroll/workbook-reader.ts`. Persistance, identités et erreurs : `src/lib/payroll/import-service.ts`. Les lecteurs natifs ne nécessitent pas eux-mêmes de migration ; le parcours accompagné exige les migrations de compatibilité et de registre du 11 novembre 2026 avant son ouverture.

ExcelJS reste utilisé pour les exports et modèles. La lecture XLS/XLSX utilise SheetJS 0.20.3 épinglé depuis la distribution officielle, avec intégrité dans le lockfile. Ne pas remplacer cette dépendance par l’ancienne version du registre npm. Documentation : https://docs.sheetjs.com/docs/getting-started/installation/nodejs/.

Tests synthétiques : `native-workbook.test.ts`, `native-import-flow.test.ts`, `tests/e2e/native-payroll.spec.ts`. Les classeurs contenant des données de paie réelles ne doivent pas être copiés dans le dépôt ni utilisés comme fixtures CI.
