"""Small indexed glTF 2.0 writer. Source coordinates in metres, Y up."""
from __future__ import annotations

from collections import defaultdict
from math import cos, sin, tau, hypot
import json
import struct
from pathlib import Path

from .materials import LIBRARY, VERSION, PaletteColour, Surface


def sub(a, b):
    return tuple(x-y for x, y in zip(a, b))


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return y*w-z*v, z*u-x*w, x*v-y*u


def unit(a):
    length = hypot(*a)
    if length < 1e-10:
        raise ValueError('Degenerate edge')
    return tuple(x/length for x in a)


class _Parts(defaultdict):
    """Keep legacy draw groups, even if a plain string and a swatch compare equal."""
    def __init__(self, factory=list):
        super().__init__(factory)
        self.hints = {}

    def __getitem__(self, key):
        # Both tri() and district cut/merge operations append through parts[key].
        # A mixed group must remain unclassified regardless of insertion order.
        if self.hints or isinstance(key, PaletteColour):
            kind = key.kind if isinstance(key, PaletteColour) else None
            if key not in self:
                self.hints[key] = kind
            elif self.hints.get(key) != kind:
                self.hints[key] = None
        return super().__getitem__(key)


class Mesh:
    """One reusable mesh. Shared vertices inside each material, sharp edges."""
    def __init__(self):
        self.parts = _Parts()

    def tri(self, a, b, c, color):
        normal = cross(sub(b, a), sub(c, a))
        if hypot(*normal) < 1e-8:
            return
        n = tuple(round(v, 7) for v in unit(normal))
        self.parts[color].extend((tuple(p), n) for p in (a, b, c))

    def quad(self, a, b, c, d, color):
        self.tri(a, b, c, color)
        self.tri(a, c, d, color)

    def prism(self, a, b, color):
        """End rings a,b, ordered so that a's normal points towards b."""
        self.quad(*reversed(a), color)
        self.quad(*b, color)
        for i in range(4):
            j = (i+1) % 4
            self.quad(a[i], a[j], b[j], b[i], color)

    def box(self, center, size, color):
        x, y, z = center
        dx, dy, dz = (s/2 for s in size)
        def ring(u):
            return [(u,y-dy,z-dz),(u,y+dy,z-dz),(u,y+dy,z+dz),(u,y-dy,z+dz)]
        self.prism(ring(x-dx), ring(x+dx), color)

    def rod(self, start, end, radius, color, sides=8):
        d = unit(sub(end, start))
        a = unit(cross(d, (1,0,0) if abs(d[0]) < .9 else (0,1,0)))
        b = cross(d, a)
        def ring(center):
            return [tuple(x+radius*(u*cos(tau*i/sides)+v*sin(tau*i/sides))
                          for x,u,v in zip(center,a,b)) for i in range(sides)]
        r, s = ring(start), ring(end)
        for i in range(sides):
            self.quad(r[i-1],r[i],s[i],s[i-1],color)
            self.tri(start,r[i],r[i-1],color)
            self.tri(end,s[i-1],s[i],color)


def iter_faces(mesh: Mesh):
    """Yield (material key, triangle) in mesh order, without transforming vertices.

    Each triangle is a tuple of three original (position, normal) pairs.
    Finish each material separately so a malformed group cannot borrow
    vertices from the next one. Do not modify the mesh while iterating.
    """
    for material, vertices in mesh.parts.items():
        it = iter(vertices)
        for triangle in zip(it, it, it, strict=True):
            yield material, triangle


def linear(hexcode):
    def channel(c):
        return c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4
    rgb = bytes.fromhex(hexcode[1:7])
    alpha = int(hexcode[7:9],16)/255 if len(hexcode)==9 else 1
    return [channel(c/255) for c in rgb]+[alpha]


class Scene:
    default_copyright = None

    def __init__(self, name, rotation=(0,0,0,1), extras=None):
        self.name = name
        self.nodes = [dict(name=name, rotation=list(rotation), children=[], extras=extras or {})]
        self.emissive = set()
        self.single_sided = set()  # Materials visible only along the triangle normals.
        self.finishes = {}  # Optional color -> (metallic, roughness) in this asset.
        self.meshes = {}
        self.objects = []

    def add(self, name, mesh, layer, position=(0,0,0), rotation=(0,0,0,1), *, parent_index=0, **props):
        if not mesh.parts:
            raise ValueError('Empty mesh: '+name)
        index = self.meshes.setdefault(mesh,len(self.meshes))
        self.nodes[parent_index].setdefault('children',[]).append(len(self.nodes))
        node = dict(name=name, mesh=index, translation=list(position), rotation=list(rotation),
                    extras=dict(layer=layer, **props))
        self.nodes.append(node)
        self.objects.append(node)

    def write(self, path, *, surfaces=None):
        data = bytearray()
        asset = dict(version='2.0', generator='Stadtform Welten')
        attribution = self.nodes[0]['extras'].get('copyright', self.default_copyright)
        if attribution is not None:
            asset['copyright'] = attribution
        doc = dict(asset=asset,
                   scene=0, scenes=[dict(nodes=[0])], nodes=self.nodes,
                   buffers=[], bufferViews=[], accessors=[], materials=[], meshes=[])
        def acc(items, *, vertex_count=None):
            indices = vertex_count is not None
            size = 1 if indices else 3
            # The dense indices run from 0 to vertex_count - 1. glTF reserves
            # 65535 for primitive restart, so 65534 is the last usable uint16.
            if indices:
                code, component = ('H', 5123) if vertex_count <= 65535 else ('I', 5125)
            else:
                code, component = 'f', 5126
            n = len(items)//size
            packed = struct.pack('<'+str(len(items))+code, *items)
            a = dict(bufferView=len(doc['bufferViews']), componentType=component,
                     count=n, type='SCALAR' if indices else 'VEC3')
            if not indices:
                real = struct.unpack('<'+str(len(items))+'f', packed)
                a.update(min=[min(real[i::3]) for i in range(3)],max=[max(real[i::3]) for i in range(3)])
            doc['bufferViews'].append(dict(buffer=0,byteOffset=len(data),byteLength=len(packed),
                                           target=34963 if indices else 34962))
            doc['accessors'].append(a)
            data.extend(packed)
            # Align the next view and the BIN chunk, outside this view's data.
            data.extend(b'\0' * (-len(data) % 4))
            return len(doc['accessors'])-1
        # Legacy strings retain their original grouping and material order.
        # If separate meshes disagree about the provenance of a swatch, leave
        # the shared material unclassified rather than guessing from RGB.
        surfaces = surfaces or {}
        palette = {}
        for mesh in self.meshes:
            for key in mesh.parts:
                kind = mesh.parts.hints.get(key, key.kind) if isinstance(key, PaletteColour) else None
                if palette.setdefault(key, kind) != kind:
                    palette[key] = None
        colors = {}
        for mesh, idx in self.meshes.items():
            primitives = []
            for key, vertices in mesh.parts.items():
                if key not in colors:
                    colors[key] = len(colors)
                    color = key.colour if isinstance(key, Surface) else key
                    rgba = linear(color)
                    mat = dict(name='Farbe '+color, doubleSided=color not in self.single_sided,
                               pbrMetallicRoughness=dict(baseColorFactor=rgba,
                                                        metallicFactor=.04, roughnessFactor=.79))
                    if rgba[3] < 1:
                        mat['alphaMode'] = 'BLEND'
                        mat['pbrMetallicRoughness']['roughnessFactor'] = .22
                    if color in self.finishes:
                        metallic,roughness = self.finishes[color]
                        mat['pbrMetallicRoughness'].update(metallicFactor=metallic,roughnessFactor=roughness)
                    if color in self.emissive:
                        mat['emissiveFactor'] = rgba[:3]
                    if isinstance(key, Surface):
                        kind = key.kind
                    elif color in surfaces:
                        kind = surfaces[color]
                    else:
                        kind = None if color in self.finishes or color in self.emissive else palette[key]
                    if kind is not None:
                        if kind not in LIBRARY:
                            raise ValueError(f'Unknown surface {kind!r}')
                        mat['extras'] = {'stadtform': {'version': VERSION, 'surface': kind}}
                    doc['materials'].append(mat)
                unique = {}
                indices = [unique.setdefault(v,len(unique)) for v in vertices]
                attr = dict(POSITION=acc([x for p,n in unique for x in p]),
                            NORMAL=acc([x for p,n in unique for x in n]))
                primitives.append(dict(attributes=attr,material=colors[key],
                                       indices=acc(indices,vertex_count=len(unique))))
            name = next(o['name'] for o in self.objects if o['mesh']==idx)
            doc['meshes'].append(dict(name=name,primitives=primitives))
        doc['buffers'] = [dict(byteLength=len(data))]
        header = json.dumps(doc,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()
        header += b' '*(-len(header)%4)
        with Path(path).open('wb') as out:
            out.write(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(data),len(header),b'JSON'))
            out.write(header)
            out.write(struct.pack('<I4s', len(data), b'BIN\0'))
            out.write(data)
        return dict(nodes=len(self.objects), unique_meshes=len(self.meshes),
                    triangles=sum(sum(len(p)//3 for p in m.parts.values()) for m in self.meshes),
                    bytes=Path(path).stat().st_size)
