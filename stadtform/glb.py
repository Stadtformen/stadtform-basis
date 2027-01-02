"""Read the static, embedded triangle meshes written by Stadtform. No external I/O."""
from dataclasses import dataclass, field
import json
from math import hypot, isfinite
from os import fstat
from pathlib import Path
from struct import Struct

from .mesh import cross


_HEADER = Struct('<4sIII4s')
_CHUNK = Struct('<I4s')
_IDENTITY = ((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0))
_VECTOR = Struct('<3f')
_INDEX = {5121: 'B', 5123: 'H', 5125: 'I'}


def _index_code(accessor):
    kind = accessor['componentType']
    if accessor['type'] != 'SCALAR' or kind not in _INDEX or accessor.get('normalized'):
        raise ValueError('Expected unsigned indices')
    return _INDEX[kind]


def triangle_format(accessor):
    """struct format for one triangle in a tightly packed GLB index array."""
    return '<' + _index_code(accessor)*3


def read_header(stream):
    """Read the JSON chunk only. Leave the file at the following chunk header."""
    raw = stream.read(_HEADER.size)
    if len(raw) != _HEADER.size:
        raise ValueError(f'Truncated GLB header in {stream.name}')
    magic, version, length, size, kind = _HEADER.unpack(raw)
    if (magic, version, length, kind) != (b'glTF', 2, fstat(stream.fileno()).st_size, b'JSON') or (
            size % 4 or size > length - _HEADER.size):
        raise ValueError(f'Invalid GLB header in {stream.name}')
    doc = json.loads(stream.read(size))
    if not isinstance(doc, dict):
        raise ValueError(f'Invalid GLB document in {stream.name}')
    return doc, length


def _get(items, index):
    if type(index) is not int or not 0 <= index < len(items):
        raise ValueError(f'Invalid glTF reference: {index!r}')
    return items[index]


def _compose(parent, node):
    """Apply a glTF matrix or T*R*S to the three parent rows (column vectors)."""
    if 'matrix' in node:
        matrix = node['matrix']
        local = [matrix[i::4] for i in range(3)]
    else:
        x, y, z, w = node.get('rotation', (0, 0, 0, 1))
        scale = node.get('scale', (1, 1, 1))
        translation = node.get('translation', (0, 0, 0))
        rotation = ((1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)),
                    (2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)),
                    (2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)))
        local = [[r*s for r,s in zip(row, scale)] + [t] for row,t in zip(rotation, translation)]
    return [[a*u+b*v+c*w+offset for (u,v,w),offset in zip(zip(*local), (0,0,0,t))]
            for a,b,c,t in parent]


def scene_meshes(doc):
    """Yield each mesh occurrence in active-scene order with XYZ rows and inherited extras."""
    scene = _get(doc['scenes'], doc.get('scene', 0))
    parents = set()

    def visit(index, parent, inherited):
        node = _get(doc['nodes'], index)
        if index in parents:
            raise ValueError('Cycle in glTF node hierarchy')
        parents.add(index)
        world = _compose(parent, node)
        extras = {**inherited, **node.get('extras', {})}
        if 'mesh' in node:
            yield node, world, extras
        for child in node.get('children', ()):
            yield from visit(child, world, extras)
        parents.remove(index)

    for root in scene.get('nodes', ()):
        yield from visit(root, _IDENTITY, {})


@dataclass
class GLB:
    """One local asset. Vertex and index arrays are decoded only on demand."""
    document: dict
    _binary: bytes = field(repr=False)

    def primitives(self):
        for node, world, extras in scene_meshes(self.document):
            mesh = _get(self.document['meshes'], node['mesh'])
            for part in mesh['primitives']:
                if part.get('mode', 4) != 4 or 'skin' in node or 'targets' in part:
                    raise ValueError('Expected static triangle geometry')
                material = (_get(self.document['materials'], part['material'])
                            if 'material' in part else None)
                yield Primitive(node, world, extras, material, self, part)

    def _values(self, index, *, indices=False):
        acc = _get(self.document['accessors'], index)
        if 'sparse' in acc or 'bufferView' not in acc or acc.get('normalized'):
            raise ValueError('Expected a dense, unnormalized accessor')
        view = _get(self.document['bufferViews'], acc['bufferView'])
        kind = acc['componentType']
        if indices:
            fmt = Struct('<' + _index_code(acc))
        else:
            if acc['type'] != 'VEC3' or kind != 5126:
                raise ValueError('Expected float32 VEC3')
            fmt = _VECTOR
        start, size = view.get('byteOffset', 0), view['byteLength']
        offset, count = acc.get('byteOffset', 0), acc['count']
        stride = view.get('byteStride', fmt.size)
        if (view['buffer'] != 0 or min(start, size, offset, count) < 0 or
                stride < fmt.size or start + size > len(self._binary) or
                offset + ((count - 1)*stride + fmt.size if count else 0) > size):
            raise ValueError('Invalid GLB accessor range')
        pos = start + offset
        if stride == fmt.size:
            return fmt.iter_unpack(memoryview(self._binary)[pos:pos + count*stride])
        return (fmt.unpack_from(self._binary, pos + i*stride) for i in range(count))


@dataclass
class Primitive:
    """One placement of a triangle primitive. Coordinates include all parent transforms."""
    node: dict
    matrix: list
    extras: dict
    material: dict | None
    _asset: GLB
    _part: dict

    def positions(self):
        """Iterate transformed XYZ positions in model metres."""
        a, b, c = self.matrix
        for x, y, z in self._asset._values(self._part['attributes']['POSITION']):
            yield (a[0]*x + a[1]*y + a[2]*z + a[3],
                   b[0]*x + b[1]*y + b[2]*z + b[3],
                   c[0]*x + c[1]*y + c[2]*z + c[3])

    def normals(self):
        """Iterate unit normals transformed by the inverse transpose, if present."""
        attr = self._part['attributes']
        if 'NORMAL' not in attr:
            return
        accessors = self._asset.document['accessors']
        if _get(accessors, attr['NORMAL'])['count'] != _get(accessors, attr['POSITION'])['count']:
            raise ValueError('NORMAL and POSITION counts differ')
        a, b, c = (r[:3] for r in self.matrix)
        cofactors = cross(b, c), cross(c, a), cross(a, b)
        det = sum(x*y for x, y in zip(a, cofactors[0]))
        if not det or not isfinite(det):
            raise ValueError('Singular normal transform')
        for x, y, z in self._asset._values(attr['NORMAL']):
            n = tuple(u*x + v*y + w*z for u, v, w in cofactors)
            length = hypot(*n)
            if not length or not isfinite(length):
                raise ValueError('Invalid normal')
            # The magnitude of 1/det cancels in normalization, its sign does not.
            yield tuple(value / (length if det > 0 else -length) for value in n)

    def triangles(self):
        """Iterate triples of vertex indices in source order, also for unindexed meshes."""
        index = self._part['attributes']['POSITION']
        count = _get(self._asset.document['accessors'], index)['count']
        if 'indices' in self._part:
            values = self._asset._values(self._part['indices'], indices=True)
            indices = (i for i, in values)
        else:
            indices = iter(range(count))
        for tri in zip(indices, indices, indices, strict=True):
            if max(tri) >= count:
                raise ValueError('Triangle outside POSITION accessor')
            yield tri


def read_glb(path):
    """Read a GLB 2.0 with one embedded buffer. Never resolve external references."""
    with Path(path).open('rb') as stream:
        doc, length = read_header(stream)
        raw = stream.read(_CHUNK.size)
        if len(raw) != _CHUNK.size or len(doc.get('buffers', ())) != 1:
            raise ValueError('Expected a single embedded GLB buffer')
        size, kind = _CHUNK.unpack(raw)
        buffer = doc['buffers'][0]
        used = buffer['byteLength']
        if (kind != b'BIN\0' or size % 4 or stream.tell() + size != length or
                'uri' in buffer or not 0 <= used <= size or size - used > 3):
            raise ValueError('Invalid GLB binary chunk')
        return GLB(doc, stream.read(used))
