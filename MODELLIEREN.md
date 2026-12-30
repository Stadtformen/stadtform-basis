# Vom einzelnen Haus zum Stadtmodell

Stadtform Basis ist aus der Arbeit an einem Modell von Düsseldorf entstanden. Für die Beispiele brauchst du weder dieses Modell noch Geodaten. Die folgenden Schritte trennen das Vermessen eines Ortes, den Bau der Geometrie und die spätere Anwendung.

## Ein Haus in fünf Minuten

Im Stammverzeichnis der Basis mit Python ab 3.11 ausführen.

```sh
python3 -B haus.py
```

Öffne `dist/Haus.glb` in einem lokalen glTF-Viewer oder importiere die Datei in Blender als glTF 2.0. Das [Beispielhaus](haus.py) ist frei erfunden. Es steht auf einem 12 × 12 m großen Hof. Die Außenmaße betragen 10 × 8 m. Die Traufe liegt 6 m, der First 9 m über dem Boden. Blick von Süden bedeutet hier einen Standort bei positivem Z mit Blick in Richtung −Z.

1. **Boden** — Die Reihenfolge der vier Ecken in `grund.quad` bestimmt die Flächennormale. Sie zeigt hier nach oben. `walk_surface='path'` macht die Fläche begehbar.
2. **Wände** — `Mesh.box` erwartet Mittelpunkt und *volle* Abmessungen. Die beiden Wandstücke an der Südseite lassen 1,40 m frei. Der Sturz beginnt bei 2,40 m. So kann man durch die Öffnung gehen. Eine aufgemalte Tür würde die Wand geschlossen lassen.
3. **Dach** — Zwei Giebeldreiecke und zwei Dachflächen teilen sich die Firstpunkte. Setze zum Üben die Firsthöhe an allen Firstpunkten von 9 auf 8 m. Die Traufe bleibt gleich. Stelle danach für den Referenztest wieder 9 m ein.
4. **Fenster** — Ein einziges Fenstermesh wird 19-mal platziert. An den Seitenwänden ist es um 90 Grad gedreht. Die Scheiben sind in diesem einfachen Beispiel dunkel und undurchsichtig. Die Materialkennung `glass` erlaubt der Anwendung eine eigene Darstellung.

Für ein einzelnes Objekt reicht eine Szene mit einem Mesh. Dieses Beispiel erzeugt einen 80 cm hohen Poller mit dem Fuß bei Y = 0.

```python
from pathlib import Path
from stadtform.materials import Surface
from stadtform.mesh import Mesh, Scene

poller = Mesh()
poller.rod((0, 0, 0), (0, .8, 0), .075, Surface('#59646b', 'steel'), sides=12)
scene = Scene('Poller')
scene.add('Stahlrohr', poller, 'street_furniture')
scene.write(Path('Poller.glb'))
```

## Geländehöhen und Fassaden

[Terrain](stadtform/terrain.py) erwartet zwei horizontale Koordinaten und die Höhe in Metern. Die Dreiecke verweisen über Indizes auf diese Punkte. Bei einer Überlagerung zählt der erste Treffer in der Reihenfolge der Gruppen und Dreiecke. Für Brücke und Straße kannst du getrennte Flächen abfragen. Außerhalb des Geländes liefert `at` den Wert `None`.

[FacadeFrame](stadtform/facade.py) folgt einer beliebigen Wandkante in der XZ-Ebene. Entfernungen zählen vom ersten Endpunkt aus. Die zweite Koordinate einer Fassadenposition ist die absolute Höhe im Modell, die dritte der vorzeichenbehaftete Abstand zur Wand. Tauschst du die Endpunkte, wechselt die Seite für positive Abstände.

```python
from stadtform.facade import FacadeFrame
from stadtform.mesh import Mesh
from stadtform.terrain import Terrain

boden = Terrain([(0, 0, 10), (6, 0, 13), (0, 6, 10)], [[(0, 1, 2)]])
hoehe = boden.at(2, 1)
assert hoehe == 11

wand = Mesh()
front = FacadeFrame(wand, (0, 1), (4, 1))
front.panel(1, 3, hoehe + 1, hoehe + 2.5, 0.02, '#637880')
front.solid(0.9, 3.1, hoehe + 0.9, hoehe + 1, 0, 0.15, '#ded9cc')
assert front.point(2, hoehe) == (2, 11, 1)
```

Hier entsteht eine Fensterscheibe mit einer vorspringenden Fensterbank. `front.local(punkt)` rechnet einen XYZ-Punkt zurück in diese Wandkoordinaten. Für reine Koordinatenumrechnungen genügt `FacadeFrame(None, start, ende)`.

## Welche Quelle beantwortet welche Frage?

Für das erste reale Gebäude genügen oft Grundriss, Dachform und ein Höhenprofil. Lege vor der Recherche den gewünschten Bauzustand fest. Im [Geoportal NRW](https://www.geoportal.nrw/) und in [TIM-online](https://www.tim-online.nrw.de/tim-online2/) kannst du die Lage prüfen. Die Tabelle verlinkt auf konkrete Angebote in Nordrhein-Westfalen.

| Frage | Quelle | Beim Modellieren beachten |
| --- | --- | --- |
| Wo sitzen Außenwände und Anbauten? | [Liegenschaftskataster NRW, ALKIS-Grundrisse](https://www.opengeodata.nrw.de/produkte/geobasis/lk/akt/) und [vereinfachte Grundrisse als GeoPackage](https://www.opengeodata.nrw.de/produkte/geobasis/lk/akt/gru_vereinfacht_gpkg/) | Gebäudekontur, Flurstücksgrenze und Dachüberstand auseinanderhalten. Innenhöfe als Löcher erhalten. |
| Wo verlaufen Traufe und First? | [3D-Gebäudemodell LoD2 als CityGML](https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/) | Vorhandene Wand- und Dachflächen übernehmen. Gauben, Durchfahrten und Arkaden gesondert prüfen. |
| Wo liegt das Gelände? | [DGM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/) für den Boden und [DOM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/) für die sichtbare Oberfläche | Bei passendem Stand und Raster liefert DOM minus DGM eine erste Höhe über Grund. Baumkronen können das Dach verdecken. |
| Wie hoch sind First, Sockel oder Brückendeck? | [LiDAR, 3D-Messdaten aus Laserscanning](https://www.opengeodata.nrw.de/produkte/geobasis/hm/3dm_l_las/) | In der Punktwolke einen schmalen Querschnitt legen. Boden, Gebäudepunkte und Vegetation getrennt betrachten. Klassen aus den Produktinformationen übernehmen. |
| Wo wechseln Beläge und wie verlaufen Wege? | [Digitale Orthofotos](https://www.opengeodata.nrw.de/produkte/geobasis/lusat/akt/dop/) | Die entzerrte Draufsicht mit dem Grundriss vergleichen. Schatten, Vegetation und Verdeckungen markieren. |
| Wie sehen Fassaden, Fensterachsen und Eingänge aus? | Eigene Fotos oder kommunale Schrägluftbilder, etwa das [Angebot der Stadt Köln](https://www.stadt-koeln.de/service/produkt/schraegluftbilder) | Mehrere Blickrichtungen und bekannte Maße verwenden. Die perspektivische Ansicht eignet sich allein kaum zum Abgreifen von Längen. Rechte vor einer Übernahme als Textur prüfen. |

Für andere Bundesländer bieten die [Geoportale der Länder](https://www.geoportal.de/apps/land) einen Einstieg. In [Bayern](https://www.geodaten.bayern.de/opengeodata/) findest du beispielsweise ebenfalls [LoD2-Gebäude](https://geodaten.bayern.de/opengeodata/OpenDataDetail.html?pn=lod2). Suche beim zuständigen Landesvermessungsamt außerdem nach Hausumringen, DGM, DOM, Orthofotos und Laserscanning. Abdeckung, Aktualität, Auflösung, Dateiformate und Nutzungsrechte unterscheiden sich je nach Land und Produkt. Für Schrägbilder lohnt sich die Suche bei der Kommune.

Halte je Objekt Quelle, URL, Objekt-ID oder Kachel, Aufnahmedatum, Bezugssystem, Lizenz und erforderliche Quellenangabe fest. Markiere geschätzte Maße. Bei Widersprüchen zuerst die Aufnahmejahre vergleichen. Für einsehbare Fotos und Geodaten gelten die jeweiligen Nutzungsbedingungen auch dann, wenn der Programmcode frei verfügbar ist.

## Lage und Höhe zusammenführen

1. Lade die Daten in einem GIS, etwa QGIS, und beschränke die Auswahl auf das Gebäude und seine Nachbarschaft. Prüfe Lage- **und** Höhenbezug der einzelnen Quellen. Transformiere sie vor der Berechnung in gemeinsame metrische Bezugssysteme. Das bloße Ändern der EPSG-Kennung verschiebt keine Koordinaten.
2. Bestimme einen gemeinsamen Ursprung `(E0, N0, H0)` für alle Baugruppen. Aus Ostwert, Nordwert und Höhe wird `(x, y, z) = (E − E0, H − H0, N0 − N)`. Ein Punkt 12 m östlich, 5 m nördlich und 3 m höher liegt also bei `(12, 3, -5)`. So bleiben auch benachbarte Kacheln passgenau.
3. Lege einen Schnitt von der Straße durch den Eingang und bis zum First. Miss Gelände, Schwelle, Traufe und First im selben System. Bei 43 m Geländehöhe, 49 m Traufe und 52 m First ergeben sich für einen Ursprung bei 43 m die Höhen 0, 6 und 9 m aus dem Beispiel.
4. Baue aus den aufbereiteten Punkten zuerst Boden und Hülle, dann Öffnungen und Details. Zerlege konkave Grundrisse mit Löchern in Dreiecke. Ein einzelnes `quad` eignet sich für eine ebene, konvexe Fläche. Prüfe Dachneigung und Giebel in zwei Ansichten.

Die Basis verarbeitet die vorbereitete Geometrie. GIS-Import, Zuschnitt und die Zuordnung zu Gebäuden gehören ins jeweilige Stadtprojekt. Rohkacheln und zugangsbeschränkte Fotos bleiben dort getrennt vom exportierten Modell.

## Vom Gebäude zum Viertel

Mit `python3 -B beispiel.py` entstehen zwei anschließende Wegstücke und eine Variante. [Der Code](beispiel.py) zeigt den Export über `ModelCatalog` und `city_index`. Im Stadtprojekt erzeugst du für jedes Gebiet eine `Scene`, platzierst Objekte im gemeinsamen System und übergibst die Szenen mit eindeutigen Namen an `ModelCatalog.add`. Trage die tatsächlichen EPSG-Kennungen und den Ursprung in den [Katalog](stadtform-v1.schema.json) ein. Die Zahlen im Beispiel sind Demonstrationswerte.

Ordne ein Gebäude möglichst vollständig einem Gebiet zu. Teile Gelände an gemeinsamen Kanten und vermeide sich überlagernde Böden. Für lange Wege, Brücken und Plätze müssen auch die angrenzenden Bereiche geladen sein. Eine Anwendungsoberfläche kann [den Katalog lesen](js/stadtformat.js) und [Gebiete nachladen](js/viertellader.js).

## Ergebnis prüfen

- **Form und Maßstab** — Kontrolliere den Umriss in der Draufsicht, Traufe und First im Profil sowie Eingang und Fenster auf Augenhöhe. Vergleiche bei Änderungen dieselben Kamerapositionen.
- **Begehbarkeit** — Prüfe Bodenhöhe und Seitenabstände am Eingang. Gehe hinein, zurück und gegen die Wand daneben. Wiederhole die Probe an Gebietsgrenzen und nach dem Entladen und erneuten Laden.
- **Automatische Probe** — [Die Tests](README.md#tests) prüfen das Beispielhaus, die Durchquerung des Eingangs und das Hindernis daneben sowie einen Hin- und Rückweg über zwei Gebiete. Ergänze für echte Gebäude passende Messpunkte und Wege im jeweiligen Stadtprojekt.
