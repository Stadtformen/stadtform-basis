"""Oriented cuts must survive a permutation but never move to another surface."""
from copy import deepcopy
import json
import unittest

from stadtform.faces import face_references, resolve_faces

GRID = dict(vertices=[[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]],
            triangles={'yard': [[0, 2, 1], [1, 2, 3]], 'path': [[0, 2, 1]]})


class Faces(unittest.TestCase):
    def setUp(self):
        self.ref = face_references(GRID, {'yard': [0]}, context='ramp')

    def test_corner_face_and_vertex_permutation(self):
        other = dict(vertices=[[1, 0, 1], [0, -0.0, 1], [1, 0, 0], [0, 0, 0]],
                     triangles={'yard': [[2, 1, 0], [1, 2, 3]]})
        refs = json.loads(json.dumps(self.ref))
        self.assertEqual(resolve_faces(other, refs, context='ramp'), {'yard': [1]})
        self.assertEqual(face_references(other, {'yard': [1]}, context='ramp'), refs)

    def test_disappearance_winding_height_and_wrong_surface(self):
        for new_face in [[0, 1, 2], [3, 2, 1], [0, 2, 4], None]:
            other = deepcopy(GRID)
            other['vertices'].append([1, 1e-10, 0])
            if new_face:
                other['triangles']['yard'][0] = new_face
            else:
                del other['triangles']['yard']
            with self.subTest(new_face=new_face), self.assertRaisesRegex(ValueError, 'ramp.*yard'):
                resolve_faces(other, self.ref, context='ramp')

    def test_duplicate_and_invalid_references(self):
        other = deepcopy(GRID)
        other['triangles']['yard'].append([1, 0, 2])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            resolve_faces(other, self.ref, context='ramp')
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            face_references(other, {'yard': [0]}, context='ramp')
        for indices in [[-1], [2], [0, 0]]:
            with self.assertRaises(ValueError):
                face_references(GRID, {'yard': indices}, context='ramp')
        for refs in [[0], self.ref['yard'] * 2]:
            with self.assertRaises(ValueError):
                resolve_faces(GRID, {'yard': refs}, context='ramp')

    def test_bad_geometry(self):
        for bad in ([0, -1, 1], [0, 1], [0, 3, 5]):
            grid = dict(vertices=GRID['vertices'], triangles={'yard': [bad]})
            with self.assertRaisesRegex(ValueError, 'ramp.*yard'):
                resolve_faces(grid, self.ref, context='ramp')
        grid = deepcopy(GRID)
        grid['vertices'][1][0] = float('nan')
        with self.assertRaisesRegex(ValueError, 'non-finite'):
            resolve_faces(grid, self.ref, context='ramp')
