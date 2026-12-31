"""Stable references for cuts in a triangulated survey, independent of list order.

A grid has three-component vertices and a mapping of surface names to index
triples. References belong to one grid and surface. The compact key is computed
from the exact, oriented triangle, without tolerances or nearest-point matching.
"""
from base64 import urlsafe_b64encode
from hashlib import blake2b
from math import isfinite
from struct import Struct


_COORDS = Struct('<9d')


def oriented_triangle(a, b, c):
    """Choose one cyclic order, preserving winding and all coordinates."""
    return min((a, b, c), (b, c, a), (c, a, b))


def _reference(points, indices):
    a, b, c = indices
    if not all(isinstance(i, int) and 0 <= i < len(points) for i in indices):
        raise ValueError('invalid vertex index')
    vertices = oriented_triangle(tuple(points[a]), tuple(points[b]), tuple(points[c]))
    if any(len(p) != 3 for p in vertices):
        raise ValueError('expected three coordinates per vertex')
    coords = [float(x) or 0.0 for p in vertices for x in p]  # canonical +0.0
    if not all(map(isfinite, coords)):
        raise ValueError('non-finite coordinate')
    digest = blake2b(_COORDS.pack(*coords), digest_size=16, person=b'city-face-v1')
    return urlsafe_b64encode(digest.digest()).decode('ascii').rstrip('=')


def _lookup(grid, kind, context):
    table = {}
    if kind not in grid['triangles']:
        raise ValueError(f'{context}: missing surface {kind!r}')
    for i, face in enumerate(grid['triangles'][kind]):
        try:
            key = _reference(grid['vertices'], face)
        except (ValueError, TypeError, OverflowError) as exc:
            raise ValueError(f'{context}: {kind} triangle {i}: {exc}') from exc
        # Identical triangles elsewhere in the surface need not prevent a cut.
        table[key] = i if key not in table else None
    return table


def _check(keys, table, label):
    if len(set(keys)) != len(keys):
        raise ValueError(f'{label}: repeated triangle reference')
    missing = [k for k in keys if k not in table]
    if missing:
        raise ValueError(f'{label}: {len(missing)} source triangles changed or missing '
                         f'(first {missing[0]}). Regenerate the dependent survey.')
    if any(table[k] is None for k in keys):
        raise ValueError(f'{label}: ambiguous source triangle')


def face_references(grid, removed, *, context):
    """Encode selected positions per surface at survey time. JSON compatible."""
    result = {}
    for kind, indices in removed.items():
        table = _lookup(grid, kind, context)
        rows = grid['triangles'][kind]
        keys = []
        for i in indices:
            if not isinstance(i, int) or not 0 <= i < len(rows):
                raise ValueError(f'{context}: {kind} triangle index {i!r} out of range')
            keys.append(_reference(grid['vertices'], rows[i]))
        _check(keys, table, f'{context}: {kind}')
        result[kind] = keys
    return result


def resolve_faces(grid, references, *, context):
    """Locate every requested face exactly once before making any changes."""
    result = {}
    for kind, keys in references.items():
        if not isinstance(keys, (list, tuple)) or not all(isinstance(k, str) for k in keys):
            raise ValueError(f'{context}: {kind} needs geometric triangle references')
        table = _lookup(grid, kind, context)
        _check(keys, table, f'{context}: {kind}')
        result[kind] = [table[key] for key in keys]
    return result
