"""Ein frei erfundenes Haus in Metern. X nach Osten, Y nach oben, Z nach Süden."""
from math import sqrt
from pathlib import Path

from stadtform.materials import Surface
from stadtform.mesh import Mesh, Scene


def haus():
    scene = Scene('Beispielhaus', extras={'source': 'Fiktive Maße, kein Standortbezug'})
    putz = Surface('#edd9b7', 'plaster')
    dach = Surface('#52616a', 'zinc')
    boden = Surface('#b7afa2', 'paving_stone')

    # Die Oberseite zeigt nach oben. Der Weg reicht durch den Eingang ins Haus.
    grund = Mesh()
    grund.quad((-6, 0, -6), (-6, 0, 6), (6, 0, 6), (6, 0, -6), boden)
    scene.add('Hof und Boden', grund, 'ground', walk_surface='path')

    # 10 × 8 m Außenmaß, 24 cm Wandstärke. Die Südseite hat eine echte Öffnung.
    wand = Mesh()
    wand.box((0, 3, -3.88), (10, 6, .24), putz)
    for seite in (-1, 1):
        wand.box((seite * 4.88, 3, 0), (.24, 6, 7.52), putz)
        wand.box((seite * 2.85, 3, 3.88), (4.3, 6, .24), putz)
    wand.box((0, 4.2, 3.88), (1.4, 3.6, .24), putz)
    wand.tri((-5, 6, 4), (5, 6, 4), (0, 9, 4), putz)
    wand.tri((5, 6, -4), (-5, 6, -4), (0, 9, -4), putz)
    scene.add('Wände und Giebel', wand, 'walls')

    # Die beiden Dachflächen teilen sich den First von Nord nach Süd.
    deckung = Mesh()
    deckung.quad((-5, 6, -4), (-5, 6, 4), (0, 9, 4), (0, 9, -4), dach)
    deckung.quad((0, 9, -4), (0, 9, 4), (5, 6, 4), (5, 6, -4), dach)
    scene.add('Satteldach', deckung, 'roof')

    # Ein Mesh für alle Fenster. Die dunklen Scheiben sind hier undurchsichtig.
    fenster = Mesh()
    rahmen = Surface('#864f36', 'wood')
    glas = Surface('#426679', 'glass')
    for x in (-.7, .7):
        fenster.box((x, 0, 0), (.1, 1.6, .14), rahmen)
    for y in (-.75, .75):
        fenster.box((0, y, 0), (1.3, .1, .14), rahmen)
    fenster.box((0, 0, 0), (1.3, 1.4, .04), glas)
    fenster.box((0, 0, 0), (.055, 1.4, .10), rahmen)
    fenster.box((0, .3, 0), (1.3, .055, .09), rahmen)
    vierteldrehung = (0, sqrt(.5), 0, sqrt(.5))  # Quaternion um die Y-Achse
    for seite in (-1, 1):
        for y in (1.6, 4.5):
            for x in (-3, 0, 3):
                if seite == 1 and x == 0 and y == 1.6:
                    continue  # Eingang frei halten
                scene.add('Fenster', fenster, 'windows', position=(x, y, seite * 4.07))
            for z in (-2, 2):
                scene.add('Fenster', fenster, 'windows', position=(seite * 5.07, y, z),
                          rotation=vierteldrehung)
    return scene


if __name__ == '__main__':
    ziel = Path('dist/Haus.glb')
    ziel.parent.mkdir(exist_ok=True)
    haus().write(ziel)
