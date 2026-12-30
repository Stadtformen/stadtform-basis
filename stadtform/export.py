"""Offline GLB groups, variants and publication in a single directory."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n',
                    encoding='utf-8')


def publish(target, assemble):
    """Assemble in isolation. Leave the last preview intact if assembly fails."""
    target = Path(target)
    target.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=target, prefix='.build-') as folder:
        stage = Path(folder)
        result = assemble(stage)
        for file in sorted(stage.iterdir(), key=lambda p: p.suffix == '.json'):
            file.replace(target / file.name)
        return result


class ModelCatalog:
    """Write one group at a time. Keep node metadata, never the geometry."""
    def __init__(self, target, *, surfaces=None, objects=()):
        self.target = Path(target)
        self.surfaces = surfaces or {}
        self.objects = objects
        self.models = {}
        self._written = set()

    def _write(self, stem, scene, space=None):
        if not stem or stem in self._written or Path(stem).name != stem:
            raise ValueError(f'Invalid or duplicate model: {stem}')
        name = stem + '.glb'
        info = scene.write(self.target / name, surfaces=self.surfaces.get(stem))
        self._written.add(stem)
        record = {'file': name, **info}
        if space is not None:
            record['space'] = space
        record.update(root=scene.nodes[0], placements=scene.objects)
        return record

    def add(self, scenes):
        for stem, scene in scenes.items():
            space = 'object' if stem in self.objects else 'world'
            self.models[stem] = self._write(stem, scene, space)

    def variant(self, model, key, stem, scene):
        parent = self.models[model]
        if key in parent.get('variants', {}):
            raise ValueError(f'Duplicate variant: {model}/{key}')
        record = self._write(stem, scene)
        parent.setdefault('variants', {})[key] = record
