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
  const {districtIndex,districtLoader,districtLayers}=await moduleAt('js/viertellader.js');
  const {loadCollision,collisionSource,fetchCollision}=await moduleAt('js/kollision.js');
  const {compileCollisions}=await moduleAt('stadtform/kollisionen.mjs');
  const {walkGeometry}=await moduleAt('js/gehinstanzen.js');
  const {combine}=await moduleAt('js/package.js');
  const {spatialView,viewForecast}=await moduleAt('js/raumsicht.js');
  {
    const {Group,PerspectiveCamera,Vector3}=await import('three');
    const rig=new Group(),camera=new PerspectiveCamera(65,1.4,.1,120);
    rig.position.set(6,0,9);
    rig.add(camera);
    const forecast=viewForecast({seconds:.5,maxDistance:2,maxAngle:.3});
    assert.throws(()=>viewForecast({seconds:0}),RangeError);
    assert.equal(forecast.predict(camera,.1),undefined);
    camera.position.y=.12;
    assert.equal(forecast.predict(camera,.1),undefined,'eye settling');
    camera.position.x=.2;
    camera.rotation.y=.02;
    const pose=camera.quaternion.clone();
    const next=forecast.predict(camera,.1);
    assert.ok(next.position.distanceTo(new Vector3(7.2,.12,9))<1e-8);
    assert.ok(Math.abs(next.rotation.y-.12)<1e-8);
    assert.ok(camera.quaternion.equals(pose)&&camera.position.x===.2);
    assert.ok(next.projectionMatrix.equals(camera.projectionMatrix));
    camera.position.z=1;
    camera.rotation.y=-.2;
    const back=forecast.predict(camera,.1);
    assert.ok(back.position.distanceTo(new Vector3(6.2,.12,12))<1e-8);
    assert.ok(Math.abs(back.rotation.y+.5)<1e-8,'bound the opposite turn');
    camera.position.x+=20;
    assert.equal(forecast.predict(camera,.1),undefined,'teleport');
    camera.rotation.y=Math.PI-.01;
    assert.equal(forecast.predict(camera,.1),undefined,'snap');
    camera.rotation.y=-Math.PI+.01;
    assert.ok(Math.abs(forecast.predict(camera,.1).quaternion.angleTo(camera.quaternion)-.1)<1e-7);
    camera.position.z+=.1;
    assert.equal(forecast.predict(camera,2),undefined,'long pause');
    forecast.reset();
    camera.position.z+=.1;
    assert.equal(forecast.predict(camera,.1),undefined,'new destination');
  }
  {
    const {Group,PerspectiveCamera,OrthographicCamera}=await import('three');
    const rig=new Group(),camera=new PerspectiveCamera(90,1,.1,100);
    rig.position.x=100;
    rig.add(camera);
    const shadow=new OrthographicCamera(-2,2,2,-2,.1,100);
    shadow.position.set(80,0,0);
    const cube=(x,z)=>[[x-1,-1,z-1],[x+1,1,z+1]];
    const boxes={front:cube(0,-20),sibling:cube(80,20),back:cube(0,20),
      edge:cube(24,-20),caster:cube(-20,-8),close:cube(0,4),
      invalid:[[8,1,1],[0,0,0]],missing:undefined};
    const names=new Set(Object.keys(boxes)),loaded=new Set();
    const select=spatialView(names,{boundsOf:n=>boxes[n],offset:[100,0,0],
      groupOf:n=>n==='sibling'?'front':n});
    const view=options=>[...select(names,loaded,[camera,shadow],options)];
    assert.deepEqual(view(),['front','sibling','caster','invalid','missing']);
    assert.deepEqual([...select(names.keys(),loaded,[camera,shadow])],view());
    const original=camera.projectionMatrix.clone();
    assert.deepEqual(view({near:5,margin:.25}),[...names].filter(n=>n!=='back'));
    assert.ok(camera.projectionMatrix.equals(original));
    assert.ok(view({keep:new Set(['back'])}).includes('back'));
    loaded.add('back');
    assert.ok(view().includes('back'));
    assert.deepEqual([...loaded],['back']);
    loaded.clear();
    camera.rotation.y=Math.PI;
    assert.deepEqual(view(),['back','caster','close','invalid','missing']);
    assert.equal(select(names,loaded,[]),names);
    const unknown=new Set(['other','front']);
    assert.equal(select(unknown,loaded,[camera]),unknown);
    shadow.projectionMatrix.elements.fill(0);
    assert.equal(select(names,loaded,[camera,shadow]),names);
    assert.deepEqual([...names],Object.keys(boxes));
  }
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

  // Verify original bytes once. The ticket can outlive the GLB and does
  // not grant a different variant or a substituted floor file.
  const east=city.model('East'),west=city.model('West');
  const ticket=await collisionSource(city.walking,east.walk,read(east.file),offset);
  assert.deepEqual(ticket,{file:east.walk.file,sha256:east.walk.sha256});
  assert.equal(await collisionSource(city.walking,east.walk,read('Frost.glb'),offset),undefined);
  assert.equal(await collisionSource(city.walking,east.walk,read(east.file),{x:0,z:0}),undefined);
  assert.equal(await fetchCollision(ticket,()=>new Response(read(west.walk.file))),undefined);

  // West is visible first. East has a verified source and gets its floor
  // first. The next request must install just the missing halves.
  const separate=walkingSurface(),sources=new Map([['East',ticket]]),requests=[];
  const take=file=>{requests.push(file);return read(file);};
  const layers=districtLayers(index.order,async (visuals,floors)=>{
    for(const id of visuals){
      const m=city.model(id),glb=take(m.file);
      await loadScene(glb,id,city.walking.offset_xz_m);
      if(!sources.has(id))sources.set(id,await collisionSource(city.walking,m.walk,glb,offset));
    }
    for(const id of floors){
      const model=await fetchCollision(sources.get(id),path=>new Response(take(path)));
      separate.attach(model,index.order.get(id));
    }
  });
  await layers.request(['West'],['East']);
  assert.deepEqual(requests,[west.file,east.walk.file]);
  assert.equal(separate.floor(46,-1),undefined);
  assert.deepEqual(separate.floor(50,-1),surface.floor(50,-1));
  await layers.request(city.world,city.world);
  const from=separate.floor(46,-1),to=separate.walk(from,4,0);
  assert.deepEqual(from,start);
  assert.deepEqual(to,across);
  assert.deepEqual(separate.walk(to,2,0,false),surface.walk(across,2,0,false));
  await layers.request(['West'],['West']);
  assert.deepEqual(separate.walk(to,-4,0),surface.walk(across,-4,0));
  assert.deepEqual(requests,[west.file,east.walk.file,east.file,west.walk.file]);

  // A new destination replaces queued work while a visual is in flight.
  // A failed floor batch is retryable. Local reconstruction can add a visual.
  const gate=Promise.withResolvers(),attempts=[];
  const changing=districtLayers(index.order,async (visuals,floors)=>{
    attempts.push([[...visuals],[...floors]]);
    if(attempts.length===1)return gate.promise;
    if(attempts.length===2)throw Error('floor unavailable');
    visuals.add('East');
  });
  const first=changing.request(['West']);
  assert.ok(changing.busy&&changing.view.busy&&!changing.walk.busy);
  const second=changing.request([],city.world);
  assert.ok(changing.view.busy&&changing.walk.busy);
  gate.resolve();
  await assert.rejects(Promise.all([first,second]),/floor unavailable/);
  assert.ok(!changing.busy);
  assert.deepEqual(changing.view.loaded,new Set(['West']));
  assert.equal(changing.walk.loaded.size,0);
  await changing.request([],city.world);
  await changing.request(city.world,city.world);
  assert.deepEqual(attempts,[[['West'],[]],[[],city.world],[[],city.world]]);
  assert.ok(!changing.view.missing(city.world)&&!changing.walk.missing(city.world));
  let tries=0;
  const retry=districtLayers(index.order,()=>{if(!tries++)throw Error('offline');});
  await assert.rejects(retry.request([],['West']),/offline/);
  assert.ok(!retry.busy&&retry.walk.missing(['West']));
  await retry.request([],['West']);
  assert.ok(!retry.walk.missing(['West']));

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
