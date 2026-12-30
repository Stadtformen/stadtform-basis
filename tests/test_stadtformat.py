"""Small, offline checks for the portable exporter."""
from copy import deepcopy
import json
from math import sqrt
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest

from stadtform.materials import LIBRARY, VERSION, PaletteColour, Surface
from stadtform.mesh import Mesh, Scene
from stadtform.stadtformat import bounds, city_index


class Stadtformat(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def export(self, *groups, finishes=None, surfaces=None):
        scene = Scene('Test')
        scene.finishes.update(finishes or {})
        for group in groups:
            mesh = Mesh()
            for colour in group:
                mesh.tri((0,0,0), (1,0,0), (0,0,1), colour)
            scene.add('Part', mesh, 'example')
        path = self.folder / 'sample.glb'
        scene.write(path, surfaces=surfaces)
        raw = path.read_bytes()
        length, = struct.unpack_from('<I', raw, 12)
        return json.loads(raw[20:20+length]), raw[20+length:]

    def test_only_extras_change(self):
        colour = '#45678980'
        original, binary = self.export([colour], finishes={colour: (.34,.17)})
        annotated, data = self.export([colour], surfaces={colour:'glass'}, finishes={colour:(.34,.17)})
        self.assertEqual(annotated['materials'][0].pop('extras'),
                         {'stadtform': {'version': VERSION, 'surface': 'glass'}})
        self.assertEqual(original, annotated)
        self.assertEqual(binary, data)
        self.assertEqual(original['materials'][0]['alphaMode'], 'BLEND')
        self.assertEqual(self.export([colour], finishes={colour:(.34,.17)})[0], original)

    def test_legacy_swatch(self):
        c = PaletteColour('#456789', 'glass')
        self.assertEqual(c, str(c))
        self.assertEqual(deepcopy(c).kind, 'glass')
        doc, _ = self.export([c])
        self.assertEqual(doc['materials'][0]['extras']['stadtform']['surface'], 'glass')
        for groups in (([c, str(c)],), ([str(c), c],), ([c], [str(c)]),
                       ([c, PaletteColour(str(c), 'steel')],)):
            doc, _ = self.export(*groups)
            self.assertEqual(len(doc['materials']), 1)
            self.assertNotIn('extras', doc['materials'][0])
        doc, _ = self.export([c], finishes={c:(.1,.2)})
        self.assertNotIn('extras', doc['materials'][0])

    def test_distinct_explicit_keys(self):
        doc, _ = self.export([Surface('#456789', k) for k in ('steel','glass')])
        self.assertEqual([m['extras']['stadtform']['surface'] for m in doc['materials']], ['steel','glass'])
        self.assertEqual([p['material'] for p in doc['meshes'][0]['primitives']], [0,1])
        for colour, kind in [('#123', 'glass'), ('#456789', 'undefined')]:
            with self.assertRaises(ValueError):
                Surface(colour, kind)
        with self.assertRaises(ValueError):
            self.export(['#123456'], surfaces={'#123456':'unknown'})

    def test_nested_bounds(self):
        s = sqrt(.5)
        doc = dict(scenes=[dict(nodes=[0,2])],
                   nodes=[dict(translation=[5,8,2], rotation=[0,0,s,s], children=[1]),
                          dict(mesh=0, scale=[-2,3,1], translation=[1,0,0]),
                          dict(mesh=0, matrix=[1,0,0,0, 0,1,0,0, 0,0,1,0, 7,-5,1,1])],
                   meshes=[dict(primitives=[dict(attributes={'POSITION':0})])],
                   accessors=[dict(min=[0,0,0], max=[2,3,4])])
        for result, expected in zip(bounds(doc), [[-4,-5,1],[9,9,6]]):
            for actual, value in zip(result, expected):
                self.assertAlmostEqual(actual, value)

    def test_city_without_collision_files(self):
        self.export([Surface('#123456', 'asphalt')])
        manifest = dict(units='m', axes=['east','up','south'], horizontal_epsg=25832, vertical_epsg=7837,
                        origin_ENH_m=[0,0,0], models={'id':dict(file='sample.glb', space='world')})
        index = city_index(self.folder, 'test', manifest)
        self.assertNotIn('walking', index)
        self.assertNotIn('walk', index['models']['id'])
        self.assertEqual(index['models']['id']['surfaces'], ['asphalt'])
        self.assertEqual(index['models']['id']['bounds_m'], [[0,0,0],[1,0,1]])
        self.assertEqual(index['material_library']['surfaces'], LIBRARY)
        with self.assertRaises(ValueError):
            city_index(self.folder, 'test', manifest, supplementary={'id':'diagram'})
