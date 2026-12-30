"""Small city without the local generators, data, or default attribution."""
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest

from stadtform.export import ModelCatalog, publish, write_json
from stadtform.materials import Surface
from stadtform.mesh import Mesh, Scene
from stadtform.stadtformat import city_index


def example(folder, collision=None):
    """Two adjoining pieces of path at y=0, a wall and an alternative surface."""
    def part(start, end, kind):
        scene = Scene('Path')
        ground = Mesh()
        ground.quad((start,0,-2), (start,0,2), (end,0,2), (end,0,-2), Surface('#779999', kind))
        scene.add('Path', ground, 'path', walk_surface='path')
        if end > 0:
            fence = Mesh()
            fence.quad((3,0,-2), (3,2,-2), (3,2,2), (3,0,2), Surface('#779999', 'steel'))
            scene.add('Fence', fence, 'fence')
        return scene

    models = ModelCatalog(folder)
    models.add({'West':part(-5, 0, 'asphalt'), 'East':part(0, 5, 'grass')})
    models.variant('East', 'winter', 'Frost', part(0, 5, 'gravel'))
    manifest = dict(units='m', axes=['east','up','south'], horizontal_epsg=25833,
                    vertical_epsg=7837, origin_ENH_m=[350000,5800000,12], models=models.models)
    write_json(folder/'stadtform.json', city_index(folder, 'example', manifest, collision=collision))


class Basis(unittest.TestCase):
    def test_no_local_defaults(self):
        with TemporaryDirectory() as output:
            folder = Path(output)
            publish(folder, example)
            index = json.loads((folder/'stadtform.json').read_text())
            self.assertEqual(index['id'], 'example')
            self.assertEqual(index['models']['East']['variants'], {'winter':'Frost'})
            self.assertEqual(index['models']['Frost']['surfaces'], ['gravel','steel'])
            raw = (folder/'West.glb').read_bytes()
            size, = struct.unpack_from('<I', raw, 12)
            self.assertNotIn('copyright', json.loads(raw[20:20+size])['asset'])

    def test_catalog_guards_names_and_variants(self):
        with TemporaryDirectory() as output:
            catalog = ModelCatalog(output)
            scene = Scene('Test')
            mesh = Mesh()
            mesh.box((0,0,0), (1,1,1), '#456789')
            scene.add('Test', mesh, 'solid')
            catalog.add({'House':scene})
            catalog.variant('House','east','Right',scene)
            for name in ['House','Right','../House']:
                with self.assertRaises(ValueError):
                    catalog.add({name:scene})
            with self.assertRaises(ValueError):
                catalog.variant('House','east','Other',scene)
            self.assertFalse((Path(output)/'Other.glb').exists())
