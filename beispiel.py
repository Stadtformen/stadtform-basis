"""Export two connected paths, a wall and a variant to dist/."""
from pathlib import Path

from stadtform.export import ModelCatalog, publish, write_json
from stadtform.materials import Surface
from stadtform.mesh import Mesh, Scene
from stadtform.stadtformat import city_index


def example(folder, collision=None):
    """Two adjoining pieces of path at y=0, a wall and an alternative surface."""
    def part(start, end, kind):
        scene = Scene('Path')
        ground = Mesh()
        ground.quad((start,0,-2), (start,0,2), (end,0,2), (end,0,-2), Surface('#779999', kind))
        scene.add('Path', ground, 'path', walk_surface='path')
        if end > 0:
            fence = Mesh()
            fence.quad((3,0,-2), (3,2,-2), (3,2,2), (3,0,2), Surface('#779999', 'steel'))
            scene.add('Fence', fence, 'fence')
        return scene

    models = ModelCatalog(folder)
    models.add({'West':part(-5, 0, 'asphalt'), 'East':part(0, 5, 'grass')})
    models.variant('East', 'winter', 'Frost', part(0, 5, 'gravel'))
    manifest = dict(units='m', axes=['east','up','south'], horizontal_epsg=25833,
                    vertical_epsg=7837, origin_ENH_m=[350000,5800000,12], models=models.models)
    write_json(folder/'stadtform.json', city_index(folder, 'example', manifest, collision=collision))


if __name__ == '__main__':
    publish(Path('dist'), example)
