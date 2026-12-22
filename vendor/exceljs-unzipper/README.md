# Lecture des classeurs ExcelJS en flux

ExcelJS 4.4.0 demande `unzipper@^0.10.11`. Le projet utilise la version
0.12.5 corrigée, installée sous le nom `unzipper-core`. Le verrou npm
conserve le nom du paquet d’origine, sa version et son empreinte.

Le seul appel concerné dans ExcelJS est `Parse({ forceStream: true })`.
En lecture directe avec la version 0.12.5, la fin du flux peut arriver
avant que le lecteur ExcelJS ait reçu le fichier interne `xl/workbook.xml`.
L’adaptateur fournit les entrées dans l’ordre et termine le flux de lecture
une fois la file vidée. Il importe uniquement le parseur ZIP pour éviter
de charger le module S3 facultatif dans les routes Next.js.

Le lecteur en mémoire continue d’utiliser JSZip. Ce module privé est
réservé à ExcelJS. Il ne fournit aucune fonction d’extraction sur disque.

Lors d’une mise à jour d’ExcelJS ou d’unzipper, vérifier le chemin interne
`lib/parse`, l’API utilisée et la résolution avec `npm ls unzipper unzipper-core`.
Rejouer `src/test/unit/dependency-regression-xlsx.test.ts` et
`tests/e2e/publication-tracking-volume.spec.ts`. Retirer le module local
et la surcharge npm quand le lecteur amont accepte directement une version
corrigée et que les tests passent sans adaptation.
