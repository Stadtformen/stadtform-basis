"""Static GLB measurements, including layouts the example writer doesn't emit."""
import json
from math import sqrt
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest

from stadtform.glb import read_glb, read_header, triangle_format
from stadtform.mesh import Mesh, Scene


class ReadGLB(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)/'mesh.glb'

    def test_roundtrip_shared_mesh_and_material(self):
        mesh = Mesh()
        mesh.tri((0,0,0), (1,0,0), (0,1,0), '#abcdef')
        scene = Scene('Pair', extras={'group': 5, 'layer': 'parent'})
        for x in (2, 9):
            scene.add(str(x), mesh, 'child', position=(x,0,0))
        scene.write(self.path)
        with self.path.open('rb') as stream:
            doc, length = read_header(stream)
            self.assertEqual(len(doc['meshes']), 1)
            self.assertEqual(length - stream.tell(), doc['buffers'][0]['byteLength'] + 8)
        a, b = read_glb(self.path).primitives()
        self.assertEqual(a.extras, {'group': 5, 'layer': 'child'})
        self.assertEqual(a.material['name'], 'Farbe #abcdef')
        self.assertEqual(list(a.positions()), [(2,0,0), (3,0,0), (2,1,0)])
        self.assertEqual(next(b.positions()), (9,0,0))
        self.assertEqual(list(a.normals()), [(0,0,1)]*3)
        self.assertEqual(list(a.triangles()), [(0,1,2)])

    def test_writer_chooses_index_width_per_primitive_and_aligns_views(self):
        mesh = Mesh()
        # 65,535 different vertices. Repeated triangles increase the index
        # count above 65,535 without increasing the largest index.
        a, b = '#112233', '#445566'
        for x in range(0, 65535, 3):
            mesh.tri((x,0,0), (x+1,0,0), (x,1,0), a)
        mesh.parts[b].extend(mesh.parts[a])
        mesh.parts[a].extend(mesh.parts[a][:6])
        mesh.tri((0,0,0), (1,0,0), (0,2,0), b)
        mesh.tri((0,0,0), (1,0,0), (0,1,0), '#778899')
        scene = Scene('Index widths')
        scene.add('Boundaries', mesh, 'test')
        scene.write(self.path)

        asset = read_glb(self.path)
        doc = asset.document
        self.assertEqual(doc['buffers'][0]['byteLength'] % 4, 0)
        for view in doc['bufferViews']:
            self.assertEqual(view['byteOffset'] % 4, 0)
        for part, kind, size in zip(doc['meshes'][0]['primitives'], (5123,5125,5123),
                                    (65541*2,65538*4,3*2), strict=True):
            acc = doc['accessors'][part['indices']]
            self.assertEqual(acc['componentType'], kind)
            self.assertEqual(doc['bufferViews'][acc['bufferView']]['byteLength'], size)
        small, large, last = asset.primitives()
        expected = [(i,i+1,i+2) for i in range(0, 65535, 3)]
        self.assertEqual(list(small.triangles()), expected + expected[:2])
        self.assertEqual(list(large.triangles()), expected + [(0,1,65535)])
        self.assertEqual(list(last.triangles()), [(0,1,2)])
        self.assertEqual(list(last.positions()), [(0,0,0), (1,0,0), (0,1,0)])

    def fixture(self, index_type=5123, indices=(2,0,1)):
        q = sqrt(.5)
        vertices = b''.join(struct.pack('<6f', *point, q,q,0)
                            for point in [(1,0,0), (0,1,0), (0,0,1)])
        data = bytes(4) + vertices
        views = [dict(buffer=0, byteOffset=4, byteLength=len(vertices), byteStride=24)]
        accessors = [dict(bufferView=0, byteOffset=offset, count=3, componentType=5126,
                          type='VEC3') for offset in (0, 12)]
        part = dict(attributes=dict(POSITION=0, NORMAL=1))
        if index_type:
            code = {5121:'B', 5123:'H', 5125:'I'}[index_type]
            packed = struct.pack('<3'+code, *indices)
            views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(packed)))
            data += packed
            accessors.append(dict(bufferView=1, count=3, componentType=index_type, type='SCALAR'))
            part['indices'] = 2
        nodes = [dict(translation=[10,20,30], rotation=[0,0,q,q], children=[1]),
                 dict(mesh=0, matrix=[-2,0,0,0, 0,3,0,0, 0,0,1,0, 1,0,0,1]),
                 dict(mesh=0, scale=[4,5,6])]
        doc = dict(asset=dict(version='2.0'), scene=1, scenes=[dict(nodes=[2]), dict(nodes=[0])],
                   nodes=nodes, meshes=[dict(primitives=[part])], accessors=accessors,
                   bufferViews=views, buffers=[dict(byteLength=len(data))])
        header = json.dumps(doc).encode()
        header += b' '*(-len(header)%4)
        data += bytes(-len(data)%4)
        self.path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(data),
                                          len(header), b'JSON') + header +
                              struct.pack('<I4s', len(data), b'BIN\0') + data)
        return read_glb(self.path)

    def test_rotation_matrix_reflection_and_interleaved_vectors(self):
        asset = self.fixture()
        part, = asset.primitives()
        self.assertIsNone(part.material)
        for actual, expected in zip(part.positions(), [(10,19,30), (7,21,30), (10,21,31)], strict=True):
            for x, y in zip(actual, expected):
                self.assertAlmostEqual(x, y)
        for normal in part.normals():
            for x, y in zip(normal, (-2/sqrt(13), -3/sqrt(13), 0)):
                self.assertAlmostEqual(x, y)
        del asset.document['scene']
        self.assertEqual(next(next(asset.primitives()).positions()), (4,0,0))

    def test_index_layouts_and_optional_normals(self):
        for kind in (5121, 5123, 5125, None):
            with self.subTest(kind=kind):
                asset = self.fixture(kind)
                del asset.document['meshes'][0]['primitives'][0]['attributes']['NORMAL']
                part, = asset.primitives()
                self.assertEqual(list(part.normals()), [])
                self.assertEqual(list(part.triangles()), [(2,0,1)] if kind else [(0,1,2)])

    def test_triangle_format_for_direct_index_reads(self):
        for kind, fmt in ((5121,'<BBB'), (5123,'<HHH'), (5125,'<III')):
            self.assertEqual(triangle_format(dict(type='SCALAR', componentType=kind)), fmt)
        for kind, shape in ((5126,'SCALAR'), (5123,'VEC3')):
            with self.assertRaises(ValueError):
                triangle_format(dict(type=shape, componentType=kind))

    def test_reject_broken_geometry(self):
        asset = self.fixture(indices=(0,1,3))
        part, = asset.primitives()
        with self.assertRaisesRegex(ValueError, 'outside'):
            list(part.triangles())
        asset.document['bufferViews'][0]['byteLength'] -= 1
        with self.assertRaisesRegex(ValueError, 'range'):
            list(part.normals())
        asset.document['accessors'][0]['sparse'] = {}
        with self.assertRaisesRegex(ValueError, 'dense'):
            list(part.positions())
        asset.document['nodes'][1]['children'] = [0]
        with self.assertRaisesRegex(ValueError, 'Cycle'):
            list(asset.primitives())
        self.path.write_bytes(self.path.read_bytes()[:-1])
        with self.assertRaisesRegex(ValueError, 'header'):
            read_glb(self.path)
