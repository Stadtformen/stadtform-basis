// Der Spaziergang fasst viele Straßenzüge in einem einzigen Mesh zusammen.
// Teilbereiche des vorhandenen Indexpuffers behalten die Zeichenreihenfolge
// bei, auch bei deckungsgleichen Flächen. Die Detailstufen teilen die Vertices.
import {Box3, Frustum, Material, Matrix4, StaticDrawUsage} from 'three';
import {detailLevels} from './detailstufen.js';
import {instanceDraws} from './instanzen.js';
import {instanceTable,drawWalkInstances} from './gehinstanzen.js';

const block = 3 * 256;       // ganze Dreiecke pro Begrenzungsbox
const minGap = 3 * 4096;     // kleine Lücken mitzeichnen, um Aufrufe zu sparen

function bounds(position,index){
  const vertices=position.array, ids=index.array, boxes=[];
  for(let start=0; start<ids.length; start+=block){
    const end=Math.min(start+block,ids.length);
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
    for(let i=start;i<end;i++){
      const j=3*ids[i], x=vertices[j], y=vertices[j+1], z=vertices[j+2];
      x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z);
      x1=Math.max(x1,x);y1=Math.max(y1,y);z1=Math.max(z1,z);
    }
    const box=new Box3();
    box.min.set(x0,y0,z0);box.max.set(x1,y1,z1);
    // Fünf Zentimeter Reserve an den Bildrändern für die Projektion in Float32.
    boxes.push(box.expandByScalar(.05));
  }
  return boxes;
}

// Nur unverformte, opake Standardflächen. Sondermaterialien, Teilansichten,
// Animationen mit veränderten Vertices und bereits gruppierte Draws durchreichen.
function eligible(obj,geo,mat,group){
  const pos=geo.attributes.position, idx=geo.index;
  return group==null && obj.isMesh && !obj.isInstancedMesh && !obj.isBatchedMesh &&
    !obj.isSkinnedMesh && !geo.morphAttributes.position && obj.frustumCulled &&
    mat.isMeshStandardMaterial && !mat.transparent && !mat.transmission &&
    !mat.wireframe && !mat.displacementMap && mat.onBeforeCompile===Material.prototype.onBeforeCompile &&
    idx?.count>=4*block && idx.count%3===0 && idx.itemSize===1 &&
    idx.usage===StaticDrawUsage && pos?.usage===StaticDrawUsage &&
    !pos.normalized && !pos.isInterleavedBufferAttribute && pos.itemSize===3 &&
    pos.array instanceof Float32Array && geo.drawRange.start===0 && geo.drawRange.count>=idx.count;
}

// Frustum im Objektraum. Three aktualisiert modelViewMatrix vor jedem Draw.
// Das Ergebnis ist eine geordnete Teilfolge der ursprünglichen Dreiecke.
export function makeRangeTest(){
  const cache=new WeakMap(), clip=new Matrix4(), frustum=new Frustum();
  return function ranges(projection,view,geometry,submit){
    const {index,attributes:{position}}=geometry;
    let entry=cache.get(geometry);
    if(!entry || entry.pos!==position || entry.idx!==index ||
       entry.pv!==position.version || entry.iv!==index.version){
      entry={pos:position,idx:index,pv:position.version,iv:index.version,boxes:bounds(position,index)};
      cache.set(geometry,entry);
    }
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(projection,view));
    let start=-1,end=0;
    for(let i=0;i<entry.boxes.length;i++){
      if(!frustum.intersectsBox(entry.boxes[i]))continue;
      const offset=i*block;
      if(start<0) start=offset;
      else if(offset-end>=minGap){
        submit(start,end-start);
        start=offset;
      }
      end=Math.min(offset+block,index.count);
    }
    if(start>=0)submit(start,end-start);
  };
}

// Three r180 akzeptiert pro Draw einen Indexabschnitt als letztes Argument.
// Nur den Hauptpass eingrenzen. Schattenkameras und Offscreen-Ziele bekommen
// unverändert den vollständigen Auftrag. Die CPU-Ansicht bleibt unverändert.
export function makeViewRenderer(renderer){
  const ranges=makeRangeTest(),view=new Matrix4();
  // Keep the earlier range culling whenever the current draw is only partial.
  function whole({object,geometry,material},camera){
    if(!eligible(object,geometry,material,null))return true;
    let full=false;
    view.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);
    ranges(camera.projectionMatrix,view,geometry,(start,count)=>{full=count===geometry.index.count;});
    return full;
  }
  const instances=instanceDraws(renderer,whole),levels=detailLevels(renderer,block);
  function draw(scene,camera,enabled,instance=enabled,lod=enabled){
    draw.instances=draw.medium=draw.far=0;
    const direct=renderer.renderBufferDirect;
    if(!enabled || !renderer.isWebGLRenderer || !direct || renderer.getRenderTarget()!==null)
      return renderer.render(scene,camera);
    const detail=lod && levels?.(camera,scene);
    const section={start:0,count:0,materialIndex:0},spans=[];
    function collect(start,count){spans.push(start,count);}
    const submit=instance && instances?.(scene,camera,direct);
    renderer.renderBufferDirect=function(eye,world,geo,mat,obj,group){
      if(eye!==camera || world!==scene || renderer.getRenderTarget()!==null)
        return direct.call(renderer,eye,world,geo,mat,obj,group);
      const joined=submit && submit(obj,geo,mat,group);
      if(joined){
        if(joined>0)draw.instances+=joined;
        return;
      }
      if(geo.isInstancedBufferGeometry && instanceTable(geo)){
        draw.instances+=drawWalkInstances(geo,eye.projectionMatrix,obj.modelViewMatrix,
          ()=>direct.call(renderer,eye,world,geo,mat,obj,group));
        return;
      }
      if(!eligible(obj,geo,mat,group))
        return direct.call(renderer,eye,world,geo,mat,obj,group);
      spans.length=0;
      ranges(eye.projectionMatrix,obj.modelViewMatrix,geo,collect);
      if(!spans.length)return;
      const reduced=detail && detail(obj,geo,mat,spans);
      if(reduced){
        draw.medium+=reduced.middle;draw.far+=reduced.far;
        section.start=0;section.count=reduced.geometry.index.count;
        if(section.count)direct.call(renderer,eye,world,reduced.geometry,mat,obj,section);
        return;
      }
      for(let i=0;i<spans.length;i+=2){
        section.start=spans[i];section.count=spans[i+1];
        direct.call(renderer,eye,world,geo,mat,obj,section);
      }
    };
    try{renderer.render(scene,camera);}
    finally{renderer.renderBufferDirect=direct;}
  }
  return draw;
}
