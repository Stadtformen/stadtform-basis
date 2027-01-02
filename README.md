# Stadtform Basis

Werkzeuge für Stadtmodelle in Metern mit nach oben gerichteter Y-Achse. Ein Stadtprojekt liefert die Geometrie, Georeferenz, Quellenangaben und örtlichen Regeln. Die Anwendung entscheidet über Kameras, Bedienung und Darstellung.

Die Basis entstand beim Modellieren von Düsseldorf. Der [Leitfaden für eigene Häuser und Städte](MODELLIEREN.md) erklärt den Weg vom Kataster und von Laserscans bis zur begehbaren Geometrie. Er enthält [amtliche Datenquellen für NRW und weitere Bundesländer](MODELLIEREN.md#welche-quelle-beantwortet-welche-frage).

## Einstieg ohne Stadtdaten

Für den ersten Export reicht Python ab 3.11. Im Projektstamm ausführen.

```sh
python3 -B haus.py
python3 -B beispiel.py
```

[Das Hausbeispiel](haus.py) erzeugt `dist/Haus.glb` mit Satteldach, 19 Fenstern und einem begehbaren Eingang.

![Ansicht des Beispielhauses mit offenem Eingang](haus.png)

[Das zweite Beispiel](beispiel.py) schreibt zwei begehbare Flächen mit einer Wand und einer Belagsvariante als `West.glb`, `East.glb` und `Frost.glb` sowie den Katalog `stadtform.json` nach `dist/`. Die GLBs lassen sich in einem glTF-Viewer öffnen. Eine fertige Stadt und eine Benutzeroberfläche gehören zur jeweiligen Anwendung.

[Geländehöhen und Fassaden](MODELLIEREN.md#geländehöhen-und-fassaden) zeigt, wie du die Höhe an einem Punkt abfragst und Fenster entlang einer Wand positionierst.

## Dreiecke vor dem Export lesen

[`iter_faces`](stadtform/mesh.py) liefert die Dreiecke eines Meshes in lokalen Koordinaten. So lässt sich zum Beispiel eine Materialgruppe mitsamt ihren ursprünglichen Normalen in ein neues Mesh kopieren.

```python
from stadtform.mesh import Mesh, iter_faces

haus = Mesh()
haus.box((0, 3, 0), (8, 6, 10), "#eeeeee")
kopie = Mesh()
for material, dreieck in iter_faces(haus):
    if material == "#eeeeee":
        kopie.parts[material].extend(dreieck)
```

Jede Ecke ist ein Paar aus Position und Normale. Reihenfolge der Materialgruppen, Umlaufrichtung und doppelte Dreiecke bleiben erhalten. Während des Lesens das Quellmesh unverändert lassen. Eine unvollständige Dreiergruppe löst `ValueError` aus.

## Exportierte Geometrie auslesen

Mit dem [GLB-Leser](stadtform/glb.py) kannst du das Hausbeispiel ohne weitere Python-Pakete nachmessen.

```python
from stadtform.glb import read_glb

for part in read_glb("dist/Haus.glb").primitives():
    points = list(part.positions())
    for i, j, k in part.triangles():
        triangle = points[i], points[j], points[k]
        print(part.node["name"], part.extras.get("layer"), triangle)
```

Jede Platzierung in der aktiven Szene erscheint einzeln. Positionen und vorhandene Normalen (`part.normals()`) berücksichtigen die gesamte Knotenhierarchie. Indizes behalten die Reihenfolge der Quelldatei auch bei Spiegelung. `part.extras` erbt Angaben der Eltern, `part.material` enthält das Material oder `None`. Koordinaten bleiben in Modellmetern. Den Bezug zur Karte legt das Stadtprojekt fest.

Der Leser unterstützt statische GLB-2.0-Dreiecke mit einem eingebetteten Puffer, dichten Float32-Vektoren und optionalen 8-, 16- oder 32-Bit-Indizes. Er lädt keine externen Dateien. Für reine Ausdehnungen genügt weiterhin der Katalog, der nur den JSON-Kopf liest.

`Scene.write` wählt die Indexbreite für jede Materialgruppe eines Meshes separat. Bis zum höchsten Index 65 534 genügen 16 Bit. Bei größeren Indizes verwendet der Export 32 Bit, da glTF den Index 65 535 bei 16 Bit reserviert. Positionen und Normalen bleiben in Float32, die Reihenfolge der Dreiecke bleibt erhalten. Eigene Leser können `part.triangles()` verwenden. Für den direkten Zugriff auf dicht gepackte Indexdaten liefert `stadtform.glb.triangle_format(accessor)` das passende Format für `struct.iter_unpack`. Füllbytes zwischen den Pufferansichten gehören nicht zum Indexfeld.

## Geländedreiecke wiederfinden

[Geometrische Verweise](stadtform/faces.py) verknüpfen einen Schnitt mit der ursprünglichen Fläche. Das Gelände enthält `vertices` mit drei Koordinaten pro Punkt und `triangles` mit Indextripeln je Belag.

```python
from stadtform.faces import face_references, resolve_faces

# Bei der Vermessung erstellen und gemeinsam mit dem Schnitt als JSON speichern.
refs = face_references(grid, {"yard": [101]}, context="rampe")
# Beim nächsten Bau vor dem Schnitt an der aktuellen Geometrie auflösen.
remove = resolve_faces(current_grid, refs, context="rampe")
```

Der Schlüssel bleibt bei umsortierten Punkten, Dreiecken oder zyklisch verschobenen Ecken gleich. Die Zuordnung gilt innerhalb des jeweiligen Geländes und Belags. Änderungen an Koordinaten, Höhen oder Umlaufrichtung sowie fehlende oder mehrdeutige Treffer stoppen den Schnitt. In diesem Fall den abhängigen Schnitt neu vermessen und prüfen. Das Verfahren verwendet die ungerundeten Koordinaten als Float64 und speichert je Fläche eine kompakte BLAKE2b-Kennung mit 128 Bit.

## Tests

Die Tests laufen offline mit Python ab 3.11 und Node.js 24. Three.js und der GLB-Lader in [tests/vendor](tests/vendor) dienen dem Integrationstest. Für sie gilt die [MIT-Lizenz von Three.js](tests/vendor/THREE-LICENSE.txt).

```sh
python3 -B -m unittest discover -s tests
node tests/check_basis.mjs
node tests/check_vorladen.mjs
node tests/check_geometriearbeit.mjs
```

[Der Integrationstest](tests/check_basis.mjs) erzeugt für die Wegstücke zusätzlich Kollisionsdateien, lädt den zweiten Abschnitt nach, prüft die Wand und geht zum Ausgangspunkt zurück. Am Haus prüft er Abmessungen, Türöffnung und Wand.

## Geometrie im Hintergrund aufbereiten

[geometryBuilder](js/geometriearbeit.js) fasst statische Meshes in Weltkoordinaten zusammen. Der Aufrufer erstellt einen Builder pro Ansicht. Im Worker gelten die Import-Maps der Seite nicht. Deshalb lädt die Anwendung dort denselben Three.js-Kern über eine Moduladresse und übergibt ihn an [geometryWorker](js/geometriekern.js).

```js
// Geometrie-Worker der Anwendung
import * as T from './vendor/three.core.min.js';
import {geometryWorker} from '../basis/js/geometriekern.js';
globalThis.onmessage = geometryWorker(T);
```

```js
// Im Viewer
import {geometryBuilder} from '../basis/js/geometriearbeit.js';
const builder = geometryBuilder({
  createWorker: () => new Worker(new URL('./geometrie-worker.js', import.meta.url), {type: 'module'})
});
const geometries = groups.map(items => builder.geometry(items));
await builder.finish();
// Erst jetzt sind alle Attribute und Indizes verfügbar.
```

Bis zum Abschluss alle Quellobjekte und ihre Weltmatrizen unverändert lassen. Ergebnisse in der gewünschten Zeichenreihenfolge einbinden. Für gewöhnliche Abschnitte einer Instanzgruppe erhält `walkInstances` die Option `geometry: builder.geometry`. Ortsabhängige Helligkeitsfunktionen kann die Anwendung als identisch geordnete Liste `shades` im Builder und als zweiten Parameter von `geometryWorker` registrieren. Die Berechnung verwendet die Höhe vor der Rundung auf Float32.

Standardmäßig laufen bis zu zwei Aufträge gleichzeitig. Ab 16.384 Vertices pro zusammenhängendem Abschnitt werden private Positions-, Normalen- und Indexpuffer an den Worker übergeben. Er bearbeitet sie direkt und sendet sie zusammen mit den Farben zurück. Geteilte GLB-Attribute bleiben beim Aufrufer. Kleine Abschnitte, unbekannte Helligkeitsfunktionen und ungeeignete Attribute werden direkt berechnet. Bei fehlendem Worker, einem Fehler oder mehr als zehn Sekunden Wartezeit pro Auftrag übernimmt die lokale Berechnung. `builder.stats()` liefert die Zähler, `builder.dispose()` beendet die Worker beim Abbau der Ansicht.

## Einbindung

- Python importiert aus [stadtform](stadtform). `Mesh` und `Scene` schreiben GLB-Dateien. `ModelCatalog` ordnet Modelle und Varianten zu. `city_index` erzeugt den [Katalog für Stadtformat 1](stadtform-v1.schema.json). Die [Materialbibliothek](stadtform/materials.py) enthält Kennungen und optionale Materialwerte.
- [openCity](js/stadtformat.js) liest den Katalog. [createWalkSystem](js/gehen.js) nimmt lokale Regeln entgegen. Für den [Kollisionsexport](stadtform/kollisionen.mjs) und die Laufzeit dieselben Regeln und denselben Versatz verwenden.
- [districtIndex und districtLoader](js/viertellader.js) steuern das Nachladen. Für getrennte Ladevorgänge nimmt `districtLayers(order, install)` mit `request(sicht, gehen)` zwei Modelllisten an. Der Installer erhält zwei Sets mit den jeweils noch fehlenden Quellen in Katalogreihenfolge. Beide können dasselbe Modell enthalten. Erst nach erfolgreichem Einbau gelten die entsprechenden Teile als geladen. Bei einem lokalen Rückfall kann der Installer das zusätzlich eingebaute Modell in das passende Set aufnehmen. Ein neues Ziel ersetzt die Warteschlange nach der laufenden Gruppe.
- [spatialView](js/raumsicht.js) wählt aus den angefragten Sichtmodellen ganze Zeichengruppen aus. Beim Einrichten die Modellgrenzen in Metern (`boundsOf`), die Gruppierung (`groupOf`) und den Versatz zur Szene (`offset`) angeben. Die zurückgegebene Funktion erhält die angefragten und geladenen Modelle als Sets, alle beteiligten Kameras einschließlich der Schattenkamera und optional `{near, margin, keep}`. `near` ist der Abstand in Metern, `margin` erweitert Breite und Höhe der Hauptprojektion anteilig. Bereits geladene Modelle, Quellen ohne sichere Grenzen und die in `keep` genannten Modelle bleiben in der Auswahl. Die Anwendung prüft vor jedem Bild erneut und lädt fehlende Gruppen vor der Anzeige. Gehflächen separat anfordern.
- [viewForecast](js/raumsicht.js) leitet aus zwei Kameraständen und der vergangenen Zeit in Sekunden einen kurzzeitigen Ausblick ab. Die mit `predict(camera, dt)` gelieferte Kamera dient nur zur Planung und wird beim nächsten Aufruf wiederverwendet. `reset()` trennt verschiedene Ziele. Nach einem Sprung, beim ersten Messpunkt und im Stillstand gibt es keine Prognose.
- [bufferPrefetch](js/vorladen.js) puffert Rohdaten. Die Anwendung liefert `read(name, signal)` für einen abbrechbaren Lesevorgang mit eigener Zeitgrenze, `bytesOf(name)` für die erwartete Dateigröße sowie `maxBytes`, `maxFiles`, `concurrency` und `ttlMs`. `plan(names)` aktualisiert die Kandidaten. Fertige Dateien können bis zum ursprünglichen Ablauf freien Platz belegen. `take(name)` übergibt eine laufende oder fertige Anfrage genau einmal. Bei einer fehlenden oder fehlerhaften Antwort regulär laden. Vor der Verwendung den Inhalt prüfen. `clear()` verwirft den Vorrat bei einem Zielwechsel, bereits übergebene Anfragen gehören dem Aufrufer. `stats()` zählt Reservierungen und Übernahmen. Das Budget umfasst die erwarteten Rohbytes im Puffer, ohne sonstige Netzwerk-, Renderer- und Browserkosten.
- [collisionSource](js/kollision.js) prüft beim Einlesen die ursprüngliche GLB und den Versatz. Das Ergebnis enthält nur den Dateipfad und die Prüfsumme der Gehdatei. `fetchCollision` prüft und entpackt sie bei Bedarf. Falls eine Prüfung scheitert, die Gehflächen aus derselben GLB wie die Darstellung ableiten. [Das Beispiel im Test](tests/check_basis.mjs) zeigt beide Ladereihenfolgen und den Rückweg.
- [Der Renderer](js/sichtfeld.js) verwendet die ES-Module aus `js/` und erwartet Three.js r180 als `three`. Eine Anwendung bindet die eigene Three.js-Instanz für alle Module gemeinsam ein. Ohne passende Renderer-Funktionen greifen die jeweiligen Rückfallpfade.

Bei Einbindung als Git-Submodul unter `basis/` lauten die Importe aus dem Projektstamm beispielsweise `from basis.stadtform.mesh import Mesh` und `import {openCity} from './basis/js/stadtformat.js'`. Den Commit im Stadtprojekt festschreiben und nach Änderungen den Export und die Wege der jeweiligen Stadt prüfen.

## Lizenz

Für den eigenen Code einschließlich der Beispiele und für die Dokumentation gilt die [GNU Affero General Public License, Version 3](LICENSE) (SPDX `AGPL-3.0-only`). Für die Dateien in [tests/vendor](tests/vendor) gilt die dort mitgelieferte [MIT-Lizenz](tests/vendor/THREE-LICENSE.txt).

Ein eigenständig erstelltes Modell erhält durch den Export allein keine AGPL-Lizenz. Maßgeblich sind der Inhalt der Ausgabe und die Rechte an ihren Ausgangsdaten, siehe Abschnitt 2 der Lizenz. Wer Programmcode mitliefert oder eine geänderte Version zur Interaktion über ein Netzwerk betreibt, sollte insbesondere die Abschnitte 4 bis 6 und 13 beachten.
