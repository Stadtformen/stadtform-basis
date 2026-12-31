"""Reading triangles must preserve all data needed for an exact copy."""
import unittest

from stadtform.materials import PaletteColour, Surface
from stadtform.mesh import Mesh, iter_faces


class MeshFaces(unittest.TestCase):
    def test_group_order_winding_duplicates_and_original_vertices(self):
        mesh = Mesh()
        glass = Surface('#123456', 'glass')
        steel = Surface('#123456', 'steel')
        a, b, c = (0, 0, 0), (1, 0, 0), (0, 0, 1)
        mesh.tri(a, b, c, glass)
        mesh.tri(a, c, b, steel)
        mesh.tri(a, b, c, glass)
        groups = list(mesh.parts.items())
        actual = list(iter_faces(mesh))
        self.assertEqual([key for key, tri in actual], [glass, glass, steel])
        self.assertEqual(actual[0], actual[1])
        self.assertEqual([p for p, n in actual[2][1]], [a, c, b])
        for (key, vertices), (expected, corners) in zip(actual, (
                (glass, groups[0][1][:3]), (glass, groups[0][1][3:]), (steel, groups[1][1])
        ), strict=True):
            self.assertIs(key, expected)
            self.assertIsInstance(vertices, tuple)
            for vertex, corner in zip(vertices, corners, strict=True):
                self.assertIs(vertex, corner)

    def test_does_not_change_palette_hints_or_recompute_normals(self):
        mesh = Mesh()
        mesh.tri((0,0,0), (1,0,0), (0,0,1), '#222222')
        paint = PaletteColour('#aabbcc', 'plaster')
        corners = [((x, 0, 0), (0, 1, x / 10)) for x in range(3)]
        mesh.parts[paint].extend(corners)
        hints = mesh.parts.hints.copy()
        (_, _), (key, tri) = iter_faces(mesh)
        self.assertIs(key, paint)
        self.assertEqual(tri, tuple(corners))
        self.assertEqual(mesh.parts.hints, hints)

    def test_empty_groups_and_incomplete_triangles(self):
        mesh = Mesh()
        self.assertEqual(list(iter_faces(mesh)), [])
        mesh.parts['#111111'] = []
        self.assertEqual(list(iter_faces(mesh)), [])
        corner = ((1, 0, 0), (0, 1, 0))
        for size in (1, 2):
            mesh.parts['#222222'] = [corner] * size
            mesh.parts['#333333'] = [corner] * (3 - size)
            with self.assertRaises(ValueError):
                list(iter_faces(mesh))
