"""Portable surface IDs. Presets describe optional finishes, never a renderer override."""
from dataclasses import dataclass
import re


def _preset(metallic, roughness):
    return {'metallicFactor': metallic, 'roughnessFactor': roughness}


# Starting values, not measurements. Wetness is a state of the same surface.
VERSION = 1
LIBRARY = {
    'asphalt': {**_preset(0, .90), 'states': {'wet': _preset(0, .28)}},
    'grass': _preset(0, .98),
    'gravel': _preset(0, .92),
    'paving_stone': _preset(0, .82),
    'concrete': _preset(0, .85),
    'plaster': _preset(0, .84),
    'brick': _preset(0, .80),
    'glass': _preset(0, .08),
    'steel': _preset(1, .35),
    'stainless_steel': _preset(1, .20),
    'aluminium': _preset(1, .25),
    'zinc': _preset(1, .48),
    'copper': _preset(1, .35),
    'wood': _preset(0, .65),
    'water': _preset(0, .06),
}


@dataclass(frozen=True, slots=True)
class Surface:
    """Explicit part key for new meshes. Same colour, different IDs stay distinct."""
    colour: str
    kind: str

    def __post_init__(self):
        if not re.fullmatch(r'#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?', self.colour):
            raise ValueError(f'Invalid colour {self.colour!r}')
        if self.kind not in LIBRARY:
            raise ValueError(f'Unknown surface {self.kind!r}')


class PaletteColour(str):
    """Mark the source of a legacy string without changing comparisons or JSON.

    Use only for single-purpose colours in a shared palette. New models that
    need distinct finishes for the same RGB value should use Surface instead.
    """
    def __new__(cls, colour, kind):
        swatch = Surface(colour, kind)
        obj = super().__new__(cls, colour)
        obj.kind = swatch.kind
        return obj

    def __getnewargs__(self):
        return str(self), self.kind
