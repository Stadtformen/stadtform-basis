// Der Index fasst je 16 × 16 der bereits um den Körperradius erweiterten
// Kollisionszellen zusammen. Die Schlüssel enthalten keine Höhenbegrenzung.
import {cell,cellStride} from './kollision.js';
const side=16;
export const districtSpan=side*cell;
const key=(x,z)=>cellStride*x+z;
export function coverageCells(model){
  const cells=new Set();
  for(let i=0;i<model.tiles.length;i+=2){
    const id=model.tiles[i],x=Math.round(id/cellStride),z=id-cellStride*x;
    cells.add(key(Math.floor(x/side),Math.floor(z/side)));
  }
  return [...cells].sort((a,b)=>a-b);
}

// Catalog order is significant even at equal heights. Keep the start group
// first, followed by the same groups of eight as in the complete walk.
export function districtIndex(names,initial,walking,offset,entryOf){
  const start=initial?names.filter(n=>initial.has(n)):[];
  const rest=initial?names.filter(n=>!initial.has(n)):names;
  const order=new Map([...start,...rest].map((n,i)=>[n,i]));
  const batch=name=>!initial?0:initial.has(name)?0:1+Math.floor((order.get(name)-start.length)/8);
  const cells=new Map(),zones=new Map(),always=new Set();
  let valid=walking?.grid_m===districtSpan && walking.cell_stride===cellStride &&
    walking.offset_xz_m?.[0]===offset.x && walking.offset_xz_m?.[1]===offset.z;
  function add(map,id,name){
    if(!map.has(id))map.set(id,new Set());
    map.get(id).add(name);
  }
  for(const name of names){
    const entry=entryOf(name);
    if(!Array.isArray(entry?.cells)||!entry.cells.every(Number.isSafeInteger)){
      valid=false;
      continue;
    }
    for(const id of entry.cells)add(cells,id,name);
    for(const zone of entry.zones??[])add(zones,zone,name);
    if(entry.always)always.add(name);
  }
  function near(out,x,z,r){
    for(let i=Math.floor((x-r)/districtSpan);i<=Math.floor((x+r)/districtSpan);i++)
      for(let j=Math.floor((z-r)/districtSpan);j<=Math.floor((z+r)/districtSpan);j++){
        const list=cells.get(key(i,j));
        if(list)for(const n of list)out.add(n);
      }
    return out;
  }
  // Include long segments between stations, lifts and both ends of a
  // slider jump. No assumption about an upper or lower walking deck.
  function path(points){
    const out=new Set();
    for(let i=0;i<points.length;i++){
      const [x,z]=points[i],[u,v]=points[i-1]??points[i];
      const steps=Math.max(1,Math.ceil(Math.hypot(u-x,v-z)/16));
      for(let j=0;j<steps;j++)near(out,x+(u-x)*j/steps,z+(v-z)*j/steps,12);
    }
    return out;
  }
  function visible(active){
    const out=new Set(always);
    for(const zone of active)for(const name of zones.get(zone)??[])out.add(name);
    return out;
  }
  return {valid,order,batch,start,rest,near,path,visible};
}

// One writer owns the scene. A destination change replaces the queue, not
// an in-flight batch. A failed batch has not yet changed the scene and may
// be requested again. Every waiter checks its own selection before moving.
export function districtLoader(order,install){
  const loaded=new Set();
  let running,wanted=new Set();
  function missing(names){
    for(const n of names)if(!loaded.has(n))return true;
    return false;
  }
  async function pump(){
    try{
      while(wanted.size){
        const batch=[];
        for(const n of wanted){
          if(!loaded.has(n))batch.push(n);
          if(batch.length===6)break;
        }
        if(!batch.length)break;
        batch.sort((a,b)=>order.get(a)-order.get(b));
        await install(batch);
        for(const n of batch)loaded.add(n);
      }
    }finally{
      running=null;
    }
  }
  function request(names){
    wanted=new Set(names);
    if(!running&&missing(wanted))running=pump();
    return running;
  }
  return {loaded,missing,request,get busy(){return !!running;}};
}
