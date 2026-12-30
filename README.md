# Stadtform Basis

Werkzeuge für Stadtmodelle in Metern mit nach oben gerichteter Y-Achse. Ein Stadtprojekt liefert die Geometrie, Georeferenz, Quellenangaben und örtlichen Regeln. Die Anwendung entscheidet über Kameras, Bedienung und Darstellung.

## Einstieg ohne Stadtdaten

Die Tests laufen offline mit Python ab 3.11 und Node.js 24. Three.js und der GLB-Lader in [tests/vendor](tests/vendor) dienen dem Integrationstest. Für sie gilt die [MIT-Lizenz von Three.js](tests/vendor/THREE-LICENSE.txt).

```sh
python3 -B -m unittest discover -s tests
node tests/check_basis.mjs
```

[Das Python-Beispiel](tests/test_basis.py) baut einen Weg aus zwei Abschnitten mit einer Wand und einer Belagsvariante. [Der Integrationstest](tests/check_basis.mjs) erzeugt dazu Kollisionsdateien, lädt den zweiten Abschnitt nach, prüft die Wand und geht zum Ausgangspunkt zurück.

## Einbindung

- Python importiert aus [stadtform](stadtform). `Mesh` und `Scene` schreiben GLB-Dateien. `ModelCatalog` ordnet Modelle und Varianten zu. `city_index` erzeugt den [Katalog für Stadtformat 1](stadtform-v1.schema.json). Die [Materialbibliothek](stadtform/materials.py) enthält Kennungen und optionale Materialwerte.
- [openCity](js/stadtformat.js) liest den Katalog. [createWalkSystem](js/gehen.js) nimmt lokale Regeln entgegen. Für den [Kollisionsexport](stadtform/kollisionen.mjs) und die Laufzeit dieselben Regeln und denselben Versatz verwenden. [districtIndex und districtLoader](js/viertellader.js) steuern das Nachladen.
- [Der Renderer](js/sichtfeld.js) verwendet die ES-Module aus `js/` und erwartet Three.js als `three`. Eine Anwendung bindet die eigene Three.js-Instanz für alle Module gemeinsam ein. Ohne passende Renderer-Funktionen greifen die jeweiligen Rückfallpfade.

Bei Einbindung als Git-Submodul unter `basis/` lauten die Importe aus dem Projektstamm beispielsweise `from basis.stadtform.mesh import Mesh` und `import {openCity} from './basis/js/stadtformat.js'`. Den Commit im Stadtprojekt festschreiben und nach Änderungen den Export und die Wege der jeweiligen Stadt prüfen.
