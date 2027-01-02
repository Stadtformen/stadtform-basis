// The walk batches are already in world space. A GPU matrix per placement
// would round twice instead of once. Instance the topology and colours, and
// look up the exact Float32 positions and normals shared by adjoining faces.
import * as T from 'three';

import {vertexWriter} from './geometriekern.js';

export function geometrySize(items){
  let vertices=0,indices=0;
  for(const {geometry:g} of items){
    vertices+=g.attributes.position.count;indices+=g.index?.count??g.attributes.position.count;
  }
  return {vertices,indices};
}

export function setGeometry(geo,{position,normal,color,index}){
  for(const [name,array] of [['position',position],['normal',normal],['color',color]])
    geo.setAttribute(name,new T.BufferAttribute(array,3));
  geo.setIndex(new T.BufferAttribute(index,1));
  return geo;
}

// Size before allocating. Growing plain JS arrays first exhausts the heap
// when the whole market is loaded.
export function walkGeometry(items,shadeFor,geo=new T.BufferGeometry()){
  const {vertices,indices}=geometrySize(items);
  const position=new Float32Array(3*vertices),normal=new Float32Array(3*vertices);
  const color=new Float32Array(3*vertices);
  const index=vertices<65535?new Uint16Array(indices):new Uint32Array(indices);
  const write=vertexWriter(T,{position,normal,color});
  let shift=0,offset=0;
  for(const obj of items){
    const g=obj.geometry,pos=g.attributes.position;
    write(pos,g.attributes.normal,0,pos.count,shift,obj.matrixWorld,obj.material.color,shadeFor?.(obj));
    for(let i=0;i<(g.index?.count??pos.count);i++)index[offset++]=shift+(g.index?g.index.getX(i):i);
    shift+=pos.count;
  }
  return setGeometry(geo,{position,normal,color,index});
}

const minCopies=4,minTriangles=3072,maxPeriod=16,maxInstances=256;
// A split can add two draw calls. Leave small runs in their original batch.
const minSaving=768*1024;
const packed=new WeakMap();

// Recognise adjacent runs, including multi-material GLB nodes. Never move a
// triangle past a different primitive, even if the same mesh occurs later.
function repetitions(items){
  const runs=[];
  const same=(a,b)=>a.geometry===b.geometry && a.material===b.material && a.userData.source===b.userData.source;
  for(let i=0;i<items.length;){
    let period=1;
    while(period<=maxPeriod && i+period<items.length && !same(items[i],items[i+period]))period++;
    if(period>maxPeriod || i+period*minCopies>items.length){i++;continue;}
    let end=i+period;
    while(end<items.length && same(items[end],items[end-period]))end++;
    const count=Math.floor((end-i)/period);
    let indices=0,vertices=0;
    for(let k=i;k<i+period;k++){
      const g=items[k].geometry;
      vertices+=g.attributes.position.count;
      indices+=g.index?.count??g.attributes.position.count;
    }
    if(count>=minCopies && indices*count>=3*minTriangles && vertices>0){
      runs.push({start:i,period,count,vertices,indices});
      i+=period*count;
    }else i+=Math.max(1,(count-1)*period);
  }
  return runs;
}

function applyTable(material,table,stride,visible){
  material.customProgramCacheKey=()=>visible?'stadtform-walk-visible':'stadtform-walk-depth';
  material.onBeforeCompile=shader=>{
    shader.uniforms.sfTable={value:table};
    shader.uniforms.sfStride={value:stride};
    if(visible)shader.uniforms.sfVisible={value:visible};
    shader.vertexShader=`
      uniform highp sampler2D sfTable;
      uniform int sfStride;
      ${visible?'uniform ivec4 sfVisible['+maxInstances/4+'];':''}
      vec3 sfRead(float id) {
        int row = gl_InstanceID;
        ${visible?'if (sfVisible[0].x >= 0) row = sfVisible[gl_InstanceID / 4][gl_InstanceID % 4];':''}
        int texel = row * sfStride + int(id);
        int width = textureSize(sfTable, 0).x;
        return texelFetch(sfTable, ivec2(texel % width, texel / width), 0).xyz;
      }
    `+shader.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = sfRead(position.y);')
      .replace('#include <begin_vertex>', 'vec3 transformed = sfRead(position.x);');
  };
}

// String(-0) loses the sign bit. Keep it even for axis-aligned normals.
const component=x=>Object.is(x,-0)?'-0':x;

function tableMesh(items,run,material,maxSize){
  const {start,period,count,vertices,indices}=run;
  const lowerBound=count*(vertices*36+indices*2);
  if(lowerBound<=minSaving)return null;
  const ids=new Float32Array(2*vertices),colors=new Float32Array(3*vertices);
  const index=vertices<65535?new Uint16Array(indices):new Uint32Array(indices);
  const template=[];
  let base=0,offset=0,stride=0;
  for(let j=0;j<period;j++){
    const obj=items[start+j],g=obj.geometry,p=g.attributes.position;
    const entries=[];
    // Share an attribute only within one primitive, before placement. Distinct
    // local points can round to the same position in just one of the copies.
    for(const [channel,attr] of [p,g.attributes.normal].entries()){
      const map=new Map();
      for(let v=0;v<p.count;v++){
        const key=component(attr.getX(v))+','+component(attr.getY(v))+','+component(attr.getZ(v));
        if(!map.has(key)){
          map.set(key,stride++);
          entries.push({channel,attr,v});
        }
        ids[2*(base+v)+channel]=map.get(key);
      }
    }
    template.push(entries);
    for(let i=0;i<p.count;i++)obj.material.color.toArray(colors,3*(base+i));
    for(let i=0;i<(g.index?.count??p.count);i++)index[offset++]=base+(g.index?g.index.getX(i):i);
    base+=p.count;
  }
  const width=Math.min(stride*count,maxSize,2048),height=Math.ceil(stride*count/width);
  const bytes=16*width*height+ids.byteLength+colors.byteLength+index.byteLength;
  if(height>maxSize || lowerBound-bytes<minSaving)return null;
  const data=new Float32Array(width*height*4),point=new T.Vector3(),normal=new T.Matrix3(),box=new T.Box3();
  const boxes=[];
  let texel=0;
  for(let i=0;i<count;i++){
    const bounds=new T.Box3();
    for(let j=0;j<period;j++){
      const world=items[start+i*period+j].matrixWorld;
      normal.getNormalMatrix(world);
      for(const {channel,attr,v} of template[j]){
        point.fromBufferAttribute(attr,v);
        if(channel)point.applyNormalMatrix(normal);
        else bounds.expandByPoint(point.applyMatrix4(world));
        point.toArray(data,4*texel++);
      }
    }
    boxes.push(bounds.expandByScalar(.05));box.union(bounds);
  }
  const table=new T.DataTexture(data,width,height,T.RGBAFormat,T.FloatType);
  table.needsUpdate=true;
  const geo=new T.InstancedBufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(ids,2));
  geo.setAttribute('color',new T.BufferAttribute(colors,3));
  geo.setIndex(new T.BufferAttribute(index,1));
  geo.instanceCount=count;
  geo.boundingBox=box;
  geo.boundingSphere=geo.boundingBox.getBoundingSphere(new T.Sphere());
  geo.addEventListener('dispose',()=>table.dispose());
  const mesh=new T.Mesh(geo,material.clone());
  mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  mesh.customDistanceMaterial=new T.MeshDistanceMaterial();
  const visible=new Int32Array(maxInstances);
  visible[0]=-1;
  applyTable(mesh.material,table,stride,visible);
  for(const m of [mesh.customDepthMaterial,mesh.customDistanceMaterial])applyTable(m,table,stride);
  packed.set(geo,{table,stride,boxes,visible});
  return mesh;
}

export function instanceTable(geo){return packed.get(geo);}

// Main pass only. Keep the order of the surviving copies. Reflections and
// shadow cameras always see the complete set through their own frustum.
const clip=new T.Matrix4(),frustum=new T.Frustum();
export function drawWalkInstances(geo,projection,view,submit){
  const {boxes,visible}=packed.get(geo);
  frustum.setFromProjectionMatrix(clip.multiplyMatrices(projection,view));
  let count=0;
  for(let i=0;i<boxes.length;i++)if(frustum.intersectsBox(boxes[i]))visible[count++]=i;
  geo.instanceCount=count;
  try{if(count)submit();}
  finally{geo.instanceCount=boxes.length;visible[0]=-1;}
  return count;
}

// Recreate the original single buffer on demand for the F3 comparison.
// It is discarded again immediately on returning to the optimised view.
function expandWalk(parts){
  // A plain part may still be waiting for its buffers during planning.
  // The comparison geometry is only requested after the whole batch is ready.
  let vertices=0,indices=0;
  for(const {geometry:g} of parts){
    const count=g.instanceCount??1;
    vertices+=g.attributes.position.count*count;
    indices+=g.index.count*count;
  }
  const geo=new T.BufferGeometry();
  const positions=new Float32Array(3*vertices),normals=new Float32Array(3*vertices),colors=new Float32Array(3*vertices);
  const index=vertices<65535?new Uint16Array(indices):new Uint32Array(indices);
  let base=0,offset=0;
  for(const {geometry:g} of parts){
    const t=packed.get(g),{position:p,normal,color}=g.attributes;
    for(let j=0;j<(g.instanceCount??1);j++){
      if(t){
        const {data}=t.table.image;
        for(let i=0;i<p.count;i++){
          const a=4*(t.stride*j+p.getX(i)),b=4*(t.stride*j+p.getY(i)),out=3*(base+i);
          for(let k=0;k<3;k++){positions[out+k]=data[a+k];normals[out+k]=data[b+k];}
        }
      }else{
        positions.set(p.array,3*base);
        normals.set(normal.array,3*base);
      }
      colors.set(color.array,3*base);
      for(let i=0;i<g.index.count;i++)index[offset++]=base+g.index.getX(i);
      base+=p.count;
    }
  }
  for(const [key,array] of [['position',positions],['normal',normals],['color',colors]])
    geo.setAttribute(key,new T.BufferAttribute(array,3));
  geo.setIndex(new T.BufferAttribute(index,1));
  return geo;
}

function variant(parts,material){
  const group=new T.Group();
  for(const mesh of parts){
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
  }
  let original;
  return {group,select(enabled){
    if(enabled && original){
      group.remove(original);
      original.geometry.dispose();
      original=null;
      group.add(...parts);
    }else if(!enabled && !original){
      original=new T.Mesh(expandWalk(parts),material);
      original.castShadow=original.receiveShadow=true;
      original.renderOrder=parts[0].renderOrder;
      group.clear();group.add(original);
    }
  }};
}

export function walkInstances(batch,material,capabilities,{shadeFor,allowInstance,geometry=walkGeometry}={}){
  const {items}=batch;
  if(T.REVISION!=='180' || !capabilities.maxVertexTextures || !capabilities.maxTextureSize ||
     capabilities.maxVertexUniforms<256 ||
     batch.opacity!==1 || items.length<minCopies)return;
  const parts=[];
  let next=0;
  function plain(end,plainMaterial=material.clone()){
    if(end===next)return;
    const slice=items.slice(next,end);
    parts.push(new T.Mesh(geometry(slice,shadeFor),plainMaterial));
  }
  for(const run of repetitions(items)){
    const end=run.start+run.count*run.period;
    const template=items.slice(run.start,run.start+run.period);
    if(template.some(o=>o.material.transparent || o.material.transmission ||
       (allowInstance && !allowInstance(o))))continue;
    // Create materials in the original sequence. Three sorts opaque meshes
    // by their material id. This preserves even coplanar drawing order.
    for(let start=run.start;start<end;){
      const count=Math.min(maxInstances,(end-start)/run.period);
      const before=next<start?material.clone():null;
      const mesh=count>=minCopies && tableMesh(items,{...run,start,count},material,capabilities.maxTextureSize);
      if(mesh){
        plain(start,before);parts.push(mesh);
        next=start+count*run.period;
      }
      start+=count*run.period;
    }
  }
  if(!parts.length)return;
  plain(items.length);
  return variant(parts,material);
}
