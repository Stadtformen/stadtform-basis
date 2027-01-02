// Only private output buffers cross the worker boundary. Source attributes
// can also serve collisions, other materials, animation or a later retry.
import * as T from 'three';
import {geometrySize,setGeometry,walkGeometry} from './gehinstanzen.js';
import {rowSize} from './geometriekern.js';

function plain(attr,size){
  return attr.isBufferAttribute&&!attr.normalized&&attr.itemSize===size&&
    attr.array.length===size*attr.count;
}

function pack({items,shadeFor,vertices,indices},shades){
  const rows=new Float64Array(items.length*rowSize);
  const position=new Float32Array(3*vertices),normal=new Float32Array(3*vertices);
  const index=vertices<65535?new Uint16Array(indices):new Uint32Array(indices);
  let row=0,offset=0,shift=0;
  for(const obj of items){
    const g=obj.geometry,{position:p,normal:n}=g.attributes;
    if(!plain(p,3)||!plain(n,3)||p.count!==n.count||
       !(p.array instanceof Float32Array)||!(n.array instanceof Float32Array)||
       g.index&&(!plain(g.index,1)||!(g.index.array instanceof Uint16Array||
         g.index.array instanceof Uint32Array||g.index.array instanceof Uint8Array)))return;
    const shade=shadeFor?.(obj),slot=shade?shades.indexOf(shade):-1;
    if(shade&&slot<0)return;
    obj.matrixWorld.toArray(rows,row);
    obj.material.color.toArray(rows,row+16);
    rows[row+19]=slot;
    rows[row+20]=p.count;
    rows[row+21]=g.index?.count??-1;
    row+=rowSize;
    position.set(p.array,shift);normal.set(n.array,shift);
    if(g.index)index.set(g.index.array,offset);
    shift+=p.count*3;
    offset+=g.index?.count??p.count;
  }
  return {rows,position,normal,index};
}

function valid(result,job,id){
  return result?.id===id&&[result.position,result.normal,result.color].every(a=>
    a instanceof Float32Array&&a.length===job.vertices*3)&&
    result.index instanceof (job.vertices<65535?Uint16Array:Uint32Array)&&
    result.index.length===job.indices;
}

// Prepare one ordered set of meshes at a time. Three objects are allocated
// by the caller in drawing order; only the numeric buffers finish out of order.
export function geometryBuilder({createWorker,shades=[],minVertices=16384,workers=2,timeout=10000}={}){
  if(![workers,minVertices,timeout].every(n=>Number.isSafeInteger(n)&&n>0)||timeout>2147483647)
    throw RangeError('Ungültige Worker-Grenzen');
  const pool=[],queue=[];
  const counts={completed:0,vertices:0,local:0,retried:0};
  let enabled=!!createWorker,running,serial=0;
  function geometry(items,shadeFor){
    if(enabled){
      const size=geometrySize(items);
      if(size.vertices>=minVertices){
        const geo=new T.BufferGeometry();
        queue.push({geo,items,shadeFor,...size});
        return geo;
      }
    }
    counts.local++;
    return walkGeometry(items,shadeFor);
  }
  function stop(slot){
    slot.worker.terminate();
    slot.cancel?.();
  }
  function dispose(){
    enabled=false;
    for(const slot of pool.splice(0))stop(slot);
  }
  function submit(slot,data,job){
    return new Promise(resolve=>{
      const id=++serial,worker=slot.worker;
      const timer=setTimeout(()=>complete(),timeout);
      function complete(result){
        clearTimeout(timer);
        worker.onmessage=worker.onerror=worker.onmessageerror=slot.cancel=null;
        resolve(result);
      }
      slot.cancel=()=>complete();
      worker.onerror=event=>{event.preventDefault?.();complete();};
      worker.onmessageerror=slot.cancel;
      worker.onmessage=({data})=>complete(valid(data,job,id)?data:undefined);
      try{
        worker.postMessage({id,...data},Object.values(data).map(a=>a.buffer));
      }catch{complete();}
    });
  }
  async function run(slotIndex,take){
    for(let job;(job=take());){
      let ready;
      if(enabled){
        const data=pack(job,shades);
        if(data){
          try{
            const slot=pool[slotIndex]??={worker:createWorker()};
            ready=await submit(slot,data,job);
          }catch{ /* Worker unavailable, e.g. a restrictive content policy. */ }
          if(!ready){counts.retried++;dispose();}
        }
      }
      if(ready){
        setGeometry(job.geo,ready);
        counts.completed++;counts.vertices+=job.vertices;
      }else{
        counts.local++;
        walkGeometry(job.items,job.shadeFor,job.geo);
      }
    }
  }
  function finish(){
    if(!queue.length)return running;
    if(running)throw Error('Geometrieauftrag läuft noch');
    // Pack only when a worker is free. Large batches first reduce the tail.
    const jobs=queue.splice(0).sort((a,b)=>a.vertices-b.vertices);
    const take=()=>jobs.pop();
    const n=Math.min(workers,jobs.length);
    running=Promise.all(Array.from({length:n},(_,i)=>run(i,take))).finally(()=>{running=null;});
    return running;
  }
  return {geometry,finish,dispose,stats:()=>({...counts,workers:pool.length})};
}
