// Only the walk's private, immutable batches own their arrays. Leave the
// collision index, moving parts and all shared GLB attributes alone.
import {instanceTable} from './gehinstanzen.js';

const delay=4000;
const page=65536; // words per idle step, at most 256 KiB

// Group Varint on differences between adjacent vertices or indices.
// Work on the actual bits, including signed zero. Four two-bit lengths per
// byte select 0, 1, 2 or 4 bytes. Large differences wrap modulo 2^32.
function words(array){
  return array instanceof Float32Array?new Uint32Array(array.buffer,array.byteOffset,array.length):array;
}

function encode(input,stride){
  const n=input.length,header=(n+3)>>>2;
  const bytes=new Uint8Array(header+4*n);
  let p=header;
  for(let i=0;i<n;i++){
    const d=(input[i]-(i<stride?0:input[i-stride]))|0;
    if(!d)continue;
    const u=((d<<1)^(d>>31))>>>0;
    const code=u<256?1:u<65536?2:3;
    bytes[i>>2]|=code<<((i&3)*2);
    bytes[p++]=u;
    if(code>1)bytes[p++]=u>>>8;
    if(code===3){bytes[p++]=u>>>16;bytes[p++]=u>>>24;}
  }
  return bytes.slice(0,p);
}

function decode(bytes,output,stride){
  let p=(output.length+3)>>>2;
  for(let i=0;i<output.length;i++){
    const code=(bytes[i>>2]>>>((i&3)*2))&3;
    let u=code?bytes[p++]:0;
    if(code>1)u|=bytes[p++]<<8;
    if(code===3)u|=(bytes[p++]<<16)|(bytes[p++]<<24);
    output[i]=(i<stride?0:output[i-stride])+((u>>>1)^-(u&1));
  }
}

// A partially encoded attribute is never detached. Cancelling the iterator
// on a quick return drops its temporary pages and leaves that array intact.
function* store(entry){
  for(const g of entry.geometries){
    const attrs=[g.index,...Object.values(g.attributes)];
    const image=instanceTable(g)?.table.image;
    if(image)attrs.push(image);
    for(const target of attrs){
      const key=target===image?'data':'array',array=target[key];
      if(array.byteLength<4096)continue;
      const input=words(array),stride=target.itemSize??4,pages=[];
      let size=0;
      for(let i=0;i<input.length;i+=page){
        const bytes=encode(input.subarray(i,i+page),stride);
        pages.push(bytes);
        size+=bytes.length;
        yield;
      }
      if(size>=array.byteLength)continue;
      entry.saved.push({target,key,type:array.constructor,length:array.length,stride,pages});
      entry.raw+=array.byteLength;
      entry.packed+=size;
      target[key]=null;
    }
  }
}

function restore(entry){
  // If compression was in progress the current, still attached array is
  // already valid. Release all references to the unfinished output.
  entry.work=null;
  for(const {target,key,type,length,stride,pages} of entry.saved){
    const array=new type(length),output=words(array);
    for(let i=0;i<pages.length;i++)decode(pages[i],output.subarray(i*page,(i+1)*page),stride);
    target[key]=array;
  }
  for(const g of entry.geometries){
    const lookup=instanceTable(g);
    if(lookup)lookup.table.needsUpdate=true;
  }
  entry.saved.length=0;
}

function collect(root,geometries=new Set()){
  root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);});
  return geometries;
}

function releaseGeometry(root,previous){
  const geometries=collect(root,previous);
  for(const g of geometries)g.dispose(); // includes the walk's GPU instance tables
  return geometries;
}

// Used by the viewer and the repeatable before/after image test. Only pass
// private walkGeometry / walkInstances output, never a shared GLB mesh.
export function parkBatch(root,variant){
  // Release the temporary F3 reference before storing the canonical parts.
  variant?.select(true);
  const state={geometries:releaseGeometry(root),saved:[],raw:0,packed:0};
  state.work=store(state);
  state.restore=()=>restore(state);
  return state;
}

// Visibility comes exclusively from the existing district rules. A timer
// also runs when the camera is stationary and there are no animation frames.
export function districtMemory(changed,{gpuOnly=false,clock=globalThis}={}){
  const entries=[],waiting=new Set(),queue=new Set();
  let timer,task,returns=0;
  function watch(root,variant){
    entries.push({root,variant});
  }
  function schedule(){
    if(timer==null && waiting.size){
      const first=waiting.values().next().value;
      timer=clock.setTimeout(release,Math.max(0,first.due-clock.performance.now()));
    }
    if(task==null && queue.size){
      task=clock.requestIdleCallback?clock.requestIdleCallback(work,{timeout:150}):clock.setTimeout(work,8);
    }
  }
  function work(deadline){
    task=null;
    const end=clock.performance.now()+4;
    do{
      const entry=queue.values().next().value;
      if(!entry)break;
      if(entry.root.visible || entry.state.work.next().done){
        entry.state.work=null;
        queue.delete(entry);
      }
    }while(clock.performance.now()<end && (!deadline || deadline.timeRemaining()>1));
    changed();
    schedule();
  }
  function release(){
    timer=null;
    const now=clock.performance.now();
    for(const entry of waiting){
      if(entry.due>now)break;
      waiting.delete(entry);
      if(entry.root.visible)continue;
      if(gpuOnly){
        // The model viewer still needs the source arrays for exports,
        // cutaways and picking. Three uploads them again on the next draw.
        releaseGeometry(entry.root,entry.previous);
        entry.previous=null;
        entry.state={raw:0,packed:0};
      }else{
        entry.state=parkBatch(entry.root,entry.variant);
        queue.add(entry);
      }
    }
    changed();
    schedule();
  }
  function prepare(uploaded=false){
    const now=clock.performance.now();
    for(const entry of entries){
      if(entry.root.visible){
        // A section can swap or remove its geometry before the district
        // becomes hidden. Remember those buffers while they are attached.
        if(gpuOnly && (uploaded || !entry.previous))
          entry.previous=collect(entry.root,entry.previous??undefined);
        if(waiting.delete(entry))changed();
        if(!entry.state)continue;
        queue.delete(entry);
        entry.state.restore?.();
        entry.state=null;
        returns++;
        changed();
      }else if(!entry.state && !waiting.has(entry)){
        entry.due=now+delay;
        waiting.add(entry);
        changed();
      }
    }
    schedule();
  }
  function stats(){
    let raw=0,packed=0,count=0;
    for(const {state} of entries)if(state){
      count++;raw+=state.raw;packed+=state.packed;
    }
    return {count,returns,packed,saved:raw-packed,pending:waiting.size+queue.size};
  }
  return {watch,prepare,stats};
}
