"""Ordered height lookup on a triangulated surface in metres."""
from collections import defaultdict
from math import floor


_CELL_SIZE = 5


def _cells(values):
    return range(floor(min(values) / _CELL_SIZE), floor(max(values) / _CELL_SIZE) + 1)


class Terrain:
    """Index (horizontal x, horizontal y, elevation) points and groups of faces.

    Each face is a triple of indices into vertices. At an overlap, the first
    matching triangle in input order wins. Keep groups and faces ordered even
    when several layers share the same horizontal coordinates.
    """

    def __init__(self, vertices, groups):
        self.vertices = vertices
        self.bins = defaultdict(list)
        for faces in groups:
            for i, j, k in faces:
                points = vertices[i], vertices[j], vertices[k]
                xs, ys, _ = zip(*points)
                for x in _cells(xs):
                    for y in _cells(ys):
                        self.bins[x, y].append(points)

    def at(self, x, y):
        """Interpolate elevation at (x, y), returning None outside the surface."""
        cell = floor(x / _CELL_SIZE), floor(y / _CELL_SIZE)
        for (u, v, z), (a, b, h), (c, d, k) in self.bins.get(cell, ()):
            area = (a - u) * (d - v) - (c - u) * (b - v)
            if abs(area) < 1e-10:
                continue
            r = ((x - u) * (d - v) - (y - v) * (c - u)) / area
            t = ((a - u) * (y - v) - (b - v) * (x - u)) / area
            # Include shared edges despite small coordinate round-off.
            if min(r, t, 1 - r - t) > -1e-6:
                return z + r * (h - z) + t * (k - z)
        return None
