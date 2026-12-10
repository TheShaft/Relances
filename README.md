# Tri des dossiers

Page web qui lit un export Excel (colonnes POI, Jalons, Caff, comcre) et range les dossiers par jalon (CRVT 1, APD, CRVT SUIVI, CRVT RI, ENVOI TRAVAUX, DOE, DOE RAR), puis par société et caff.

Utilisation : ouvrir `index.html` (ou le site GitHub Pages), déposer le fichier Excel, toucher une tuile.

La correspondance caff → société se modifie en bas de la page et reste enregistrée dans le navigateur.

## Historique des indicateurs

À chaque fichier déposé, la page enregistre un instantané daté (jour de téléchargement du fichier) : nombre de dossiers par jalon, par société et par caff. Un seul instantané par jour, le dernier dépôt du jour remplace le précédent.

Le bouton « Historique » affiche une ligne par dépôt avec l'écart par rapport au dépôt précédent, filtrable par société, exportable en Excel.

Stockage : Firebase, même projet et même compte que Suivi-dossier (`users/<uid>/relancesHisto/<AAAA-MM-JJ>`, couvert par les règles existantes), avec une copie dans le navigateur. Sans connexion, l'historique reste sur l'appareil et part dans Firebase à la prochaine connexion. Fichiers : `histo.js`, `firebase-config.js`.
