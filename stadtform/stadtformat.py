"""Small, engine-independent city index. Only read JSON headers, never vertex buffers."""
from math import isfinite
from pathlib import Path
import json
import struct

from .materials import LIBRARY, VERSION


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


def bounds(doc):
    """Conservative bounds in metres after node transforms, including shared meshes."""
    lower, upper = [float('inf')]*3, [-float('inf')]*3
    identity = ((1,0,0,0), (0,1,0,0), (0,0,1,0))

    def visit(index, parent):
        node = doc['nodes'][index]
        world = _compose(parent, node)
        if 'mesh' in node:
            for part in doc['meshes'][node['mesh']]['primitives']:
                positions = doc['accessors'][part['attributes']['POSITION']]
                for i,row in enumerate(world):
                    lo = hi = row[3]
                    for factor,a,b in zip(row, positions['min'], positions['max']):
                        lo += factor*(a if factor >= 0 else b)
                        hi += factor*(b if factor >= 0 else a)
                    lower[i] = min(lower[i], lo)
                    upper[i] = max(upper[i], hi)
        for child in node.get('children', ()):
            visit(child, world)

    for root in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(root, identity)
    if not all(map(isfinite, lower + upper)):
        raise ValueError('Missing finite model bounds')
    return [lower, upper]


def _asset(path, space):
    with path.open('rb') as f:
        magic, version, length, size, kind = struct.unpack('<4sIII4s', f.read(20))
        if (magic, version, length, kind) != (b'glTF', 2, path.stat().st_size, b'JSON'):
            raise ValueError(f'Invalid GLB header in {path.name}')
        doc = json.loads(f.read(size))
    used = set()
    for material in doc.get('materials', []):
        tag = material.get('extras', {}).get('stadtform')
        if tag is not None:
            if tag.get('version') != VERSION or tag.get('surface') not in LIBRARY:
                raise ValueError(f'Unregistered surface in {path.name}')
            used.add(tag['surface'])
    return dict(file=path.name, space=space, bytes=length, bounds_m=bounds(doc), surfaces=sorted(used))


def city_index(folder, city_id, manifest, *, supplementary=None, collision=None):
    """Generate an independent entry point without copying placements or app-specific rules."""
    folder = Path(folder)
    coordinates = {key: manifest[key] for key in
                   ('units', 'axes', 'horizontal_epsg', 'vertical_epsg', 'origin_ENH_m')}
    models = {}
    index = dict(format='stadtform', schema_version=1, id=city_id, coordinates=coordinates,
                 material_library=dict(version=VERSION, surfaces=LIBRARY), models=models)

    def add(key, file, space):
        if key in models or Path(file).name != file:
            raise ValueError(f'Invalid model entry {key}: {file}')
        models[key] = _asset(folder / file, space)
        return models[key]

    for key, record in manifest['models'].items():
        model = add(key, record['file'], record['space'])
        for variant, data in record.get('variants', {}).items():
            child = Path(data['file']).stem
            model.setdefault('variants', {})[variant] = child
            add(child, data['file'], record['space'])['variant_of'] = key
    for key, space in (supplementary or {}).items():
        add(key, key + '.glb', space)
    if collision:
        # At coincident floors the walk's insertion order matters. Variants
        # inherit their parent's slot, independently of JSON object ordering.
        index['walking'] = dict(version=collision['version'], compression='gzip', grid_m=collision['grid'],
                                offset_xz_m=collision['offset'], cell_stride=10000,
                                order=[key for key in collision['files'] if 'variant_of' not in models.get(key, {})])
        for key, info in collision['files'].items():
            file = key + '.walk'
            if key not in models or not (folder / file).is_file():
                raise ValueError(f'Missing collision pair for {key}')
            models[key]['walk'] = dict(file=file, glb_sha256=info['glb'], sha256=info['walk'],
                                       cells=info['cells'])
    return index
