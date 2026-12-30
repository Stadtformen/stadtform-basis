"""Construct facade details in a frame following a horizontal segment."""
from math import hypot


class FacadeFrame:
    """Map distance along a wall, absolute height and offset to world XYZ.

    The endpoints are (x, z) pairs in metres. Looking from start to end in
    the XZ plane, a positive offset follows the normal (-v, u). Reversing
    the endpoints reverses that normal. A frame used only for coordinate
    conversions can be constructed with mesh=None.
    """

    def __init__(self, mesh, start, end):
        self.m = mesh
        self.x, self.z = start
        dx, dz = end[0] - self.x, end[1] - self.z
        self.length = hypot(dx, dz)
        if self.length == 0:
            raise ValueError('A facade needs two distinct endpoints')
        self.u, self.v = dx / self.length, dz / self.length

    def point(self, distance, height, offset=0):
        """Return a world point with the given absolute height."""
        return (self.x + distance * self.u - offset * self.v,
                height,
                self.z + distance * self.v + offset * self.u)

    def local(self, point):
        """Return distance, height and signed offset for a world point."""
        x, y, z = point
        x -= self.x
        z -= self.z
        return self.u * x + self.v * z, y, self.u * z - self.v * x

    def _corners(self, left, right, bottom, top, offset):
        return (self.point(left, bottom, offset), self.point(right, bottom, offset),
                self.point(right, top, offset), self.point(left, top, offset))

    def panel(self, left, right, bottom, top, offset, colour):
        """Add one rectangular face pointing along the positive normal."""
        self.m.quad(*self._corners(left, right, bottom, top, offset), colour)

    def solid(self, left, right, bottom, top, back, front, colour):
        """Add a rectangular solid between two offsets, back to front."""
        a = self._corners(left, right, bottom, top, back)
        b = self._corners(left, right, bottom, top, front)
        self.m.prism(a, b, colour)
