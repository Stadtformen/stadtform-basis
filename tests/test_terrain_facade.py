"""City-independent checks for height queries and facade geometry."""
import unittest

from stadtform.facade import FacadeFrame
from stadtform.mesh import Mesh
from stadtform.terrain import Terrain


class TerrainTests(unittest.TestCase):
    def test_slope_boundary_and_missing(self):
        surface = Terrain([(-5, 0, 3), (0, 0, 8), (0, 5, 13)], [[[0, 1, 2]]])
        self.assertEqual(surface.at(-5, 0), 3)
        self.assertEqual(surface.at(-1, 1), 8)
        self.assertEqual(surface.at(0, 5), 13)
        self.assertIsNone(surface.at(-5, 4))
        self.assertIsNone(surface.at(100, 100))

    def test_order_and_degenerate_faces(self):
        points = [(0, 0, 1), (0, 0, 4), (1, 0, 1), (0, 1, 1), (1, 0, 4), (0, 1, 4)]
        low, high = (0, 2, 3), (1, 4, 5)
        self.assertEqual(Terrain(points, [[(0, 1, 2)], [low], [high]]).at(.1, .2), 1)
        self.assertEqual(Terrain(points, [[high, low]]).at(.1, .2), 4)
        self.assertIsNone(Terrain(points, [[(0, 1, 2)]]).at(0, 0))

    def test_shared_edge_and_reversed_winding(self):
        points = [(0, 0, 0), (10, 0, 5), (10, 10, 10), (0, 10, 5)]
        surface = Terrain(points, [[(0, 1, 2)], [(3, 2, 0)]])
        self.assertAlmostEqual(surface.at(5, 5), 5)
        self.assertAlmostEqual(surface.at(1, 6), 3.5)
        self.assertAlmostEqual(surface.at(9, 6), 7.5)


class FrameTests(unittest.TestCase):
    def test_orientation_and_inverse(self):
        frame = FacadeFrame(None, (1, 2), (4, 6))
        self.assertEqual(frame.length, 5)
        self.assertEqual(frame.point(5, 3), (4, 3, 6))
        self.assertEqual(frame.point(0, 2, 5), (-3, 2, 5))
        for expected in [(0, 13, 0), (2, 7, -.2), (-.4, 0, 3)]:
            for a, b in zip(frame.local(frame.point(*expected)), expected):
                self.assertAlmostEqual(a, b)
        reverse = FacadeFrame(None, (4, 6), (1, 2))
        self.assertEqual(reverse.point(5, 2, -5), (-3, 2, 5))

    def test_zero_length(self):
        with self.assertRaises(ValueError):
            FacadeFrame(None, (1, 2), (1, 2))

    def test_panel_and_solid_keep_face_order(self):
        mesh, expected = Mesh(), Mesh()
        frame = FacadeFrame(mesh, (0, 0), (5, 0))
        front = [(1, 2, 1), (3, 2, 1), (3, 6, 1), (1, 6, 1)]
        back = [(1, 2, 0), (3, 2, 0), (3, 6, 0), (1, 6, 0)]
        frame.panel(1, 3, 2, 6, 1, '#000000')
        expected.quad(*front, '#000000')
        frame.solid(1, 3, 2, 6, 0, 1, '#eeeeee')
        expected.prism(back, front, '#eeeeee')
        self.assertEqual(mesh.parts, expected.parts)
