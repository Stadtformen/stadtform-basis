// Take only the portable modules and a tiny synthetic city to a clean directory.
// Neither the Python generator nor the JS runtime has the local city in scope.
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const src=p=>new URL('../'+p,import.meta.url);
const folder=mkdtempSync(join(tmpdir(),'stadtform-basis-'));
const file=p=>join(folder,p);
const read=p=>readFileSync(file(p));
const moduleAt=p=>import(pathToFileURL(file(p)));
function exportExample(){
  const script=`import json, sys
from pathlib import Path
sys.path.insert(0, '.')
from beispiel import example
collision = Path('collision.json')
example(Path.cwd(), json.loads(collision.read_text()) if collision.exists() else None)`;
  execFileSync('python3',['-I','-B','-c',script],{cwd:folder,stdio:'inherit'});
}
const vendor=src('tests/vendor/three.module.min.js').href;
registerHooks({resolve(id,context,next){return next(id==='three'?vendor:id,context);}});
try{
  for(const path of ['stadtform','js','beispiel.py','haus.py'])cpSync(src(path),file(path),{recursive:true});
  exportExample();
  const {GLTFLoader}=await import(src('tests/vendor/GLTFLoader.js'));
  const {openCity}=await moduleAt('js/stadtformat.js');
  const {createWalkSystem}=await moduleAt('js/gehen.js');
  const {districtIndex,districtLoader}=await moduleAt('js/viertellader.js');
  const {loadCollision}=await moduleAt('js/kollision.js');
  const {compileCollisions}=await moduleAt('stadtform/kollisionen.mjs');
  const {walkGeometry}=await moduleAt('js/gehinstanzen.js');
  const {combine}=await moduleAt('js/package.js');
  await moduleAt('js/sichtfeld.js');
  await moduleAt('js/viertelspeicher.js');

  const {prepareWalkModel,walkingSurface,collisionModel}=createWalkSystem();
  const loader=new GLTFLoader(),offset={x:48,z:-1};
  const buffer=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  async function loadScene(bytes,source,[x,z]){
    const {scene}=await loader.parseAsync(buffer(bytes),'');
    scene.position.set(x,0,z);
    prepareWalkModel(scene,source);
    scene.updateMatrixWorld(true);
    return scene;
  }
  // The opening is real geometry. The adjacent wall must still stop a walker.
  execFileSync('python3',['-B','haus.py'],{cwd:folder,stdio:'inherit'});
  const house=await loadScene(read('dist/Haus.glb'),'Haus',[0,0]);
  const yard=walkingSurface();
  yard.attach(collisionModel(house,'Haus'));
  const front=yard.floor(0,5);
  const inside=yard.walk(front,0,-3,false);
  assert.ok(inside.z<2.01);
  assert.ok(yard.walk(inside,0,3,false).z>4.99);
  assert.ok(yard.walk(yard.floor(2,5),0,-3,false).z>4);
  const {Box3}=await import('three');
  const box=new Box3().setFromObject(house,true);
  assert.deepEqual(box.min.toArray(),[-6,0,-6]);
  assert.deepEqual(box.max.toArray(),[6,9,6]);

  const base=openCity(JSON.parse(read('stadtform.json')));
  const collision=await compileCollisions({target:folder,offset:[offset.x,offset.z],
    models:base.world.map(id=>({id})),loadScene,collisionModel});
  writeFileSync(file('collision.json'),JSON.stringify(collision));
  exportExample();
  const city=openCity(JSON.parse(read('stadtform.json')));
  assert.deepEqual(city.world,['West','East']);
  assert.deepEqual(city.walking.order,city.world);
  assert.equal(city.model('East','winter').file,'Frost.glb');
  const index=districtIndex(city.walking.order,null,city.walking,offset,id=>city.model(id).walk);
  assert.ok(index.valid);
  assert.deepEqual(index.path([[46,-1],[50,-1]]),new Set(['West','East']));
  const surface=walkingSurface();
  const stream=districtLoader(index.order,async batch=>{
    for(const id of batch){
      const m=city.model(id);
      const model=await loadCollision(city.walking,m.walk,read(m.file),offset,p=>new Response(read(p)));
      surface.attach(model,index.order.get(id));
    }
  });
  await stream.request(index.near(new Set(),46,-1,0));
  const start=surface.floor(46,-1);
  assert.equal(start.y,0);
  assert.equal(surface.floor(50,-1),undefined);
  await stream.request(index.near(new Set(),50,-1,0));
  const across=surface.walk(start,4,0);
  assert.equal(across.source,'East');
  assert.ok(surface.walk(across,2,0,false).x<51);
  assert.equal(surface.walk(across,-4,0).source,'West');

  const merged=combine(city.world.map(id=>buffer(read(city.model(id).file))));
  const {scene}=await loader.parseAsync(merged,'');
  const seen=new Set(),meshes=[];
  scene.traverse(o=>{if(o.isMesh){seen.add(city.surface(o.material).id);meshes.push(o);}});
  assert.deepEqual(seen,new Set(['asphalt','grass','steel']));
  // A local source name must have no effect on a generic consumer.
  const expected=walkGeometry(meshes).attributes.color.array;
  for(const mesh of meshes)mesh.userData.source='KIT';
  assert.deepEqual(walkGeometry(meshes).attributes.color.array,expected);
  console.log('House, entrance, two districts, variant, walking in both directions and wall verified.');
}finally{
  rmSync(folder,{recursive:true,force:true});
}
