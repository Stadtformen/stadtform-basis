"""Small city without the local generators, data, or default attribution."""
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest

from beispiel import example
from stadtform.export import ModelCatalog, publish
from stadtform.mesh import Mesh, Scene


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
