import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {isMainThread,parentPort,Worker} from 'node:worker_threads';
import * as T from './vendor/three.module.min.js';
import {geometryWorker} from '../js/geometriekern.js';

const shade=y=>.52+.48*Math.min(1,Math.max(0,(y-2)/6));
if(!isMainThread){
  const run=geometryWorker(T,[shade]);
  globalThis.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
  parentPort.on('message',data=>run({data}));
}else{
  const vendor=new URL('./vendor/three.module.min.js',import.meta.url).href;
  registerHooks({resolve(id,context,next){return next(id==='three'?vendor:id,context);}});
  const {geometryBuilder}=await import('../js/geometriearbeit.js');
  const {walkGeometry}=await import('../js/gehinstanzen.js');
  const block=new T.BoxGeometry(1,3,5);
  function mesh(g,x){
    const m=new T.Mesh(g,new T.MeshStandardMaterial());
    m.material.color.setRGB(.12456789012,.456789145,.712345678);
    m.rotation.set(.25,-.73,.19);m.scale.set(-.3,1.774,2.4);
    m.position.set(x,5.000000321,-.2);m.updateMatrixWorld(true);
    return m;
  }
  const a=mesh(block,-.003),b=mesh(block,4039.786),c=mesh(block.toNonIndexed(),11);
  const items=[a,c,b],shadeFor=obj=>obj===b?undefined:shade;
  const expected=walkGeometry(items,shadeFor);
  function equal(geo,original=expected){
    for(const key of ['position','normal','color','index']){
      const arr=g=>key==='index'?g.index.array:g.getAttribute(key).array;
      const x=arr(geo),y=arr(original);
      assert.equal(x.constructor,y.constructor,key);
      assert.deepEqual(new Uint8Array(x.buffer),new Uint8Array(y.buffer),key);
    }
  }
  let live=0,peak=0,transfers=0;
  function createWorker(){
    const worker=new Worker(new URL(import.meta.url));
    live++;peak=Math.max(peak,live);
    const port={
      terminate(){live--;worker.terminate();},
      postMessage(data,transfer){
        worker.postMessage(data,transfer);transfers++;
        assert(transfer.every(buffer=>!buffer.byteLength));
      }
    };
    worker.on('message',data=>port.onmessage?.({data}));
    worker.on('error',error=>port.onerror?.(error));
    worker.on('messageerror',error=>port.onmessageerror?.(error));
    return port;
  }
  const options={createWorker,minVertices:1,shades:[shade]};
  const builder=geometryBuilder(options);
  try{
    // One source appears in different outputs and must remain usable while
    // the private copies are in transit, also after another call to finish.
    const jobs=Array.from({length:5},()=>builder.geometry(items,shadeFor));
    const pending=builder.finish();
    assert.equal(builder.finish(),pending);
    assert.equal(transfers,2);
    equal(walkGeometry(items,shadeFor));
    await pending;
    jobs.forEach(g=>equal(g));
    assert.equal(peak,2);assert.equal(transfers,5);
    assert.equal(builder.stats().completed,5);
    for(const count of [65534,65535,65536]){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.BufferAttribute(new Float32Array(count*3),3));
      g.setAttribute('normal',new T.BufferAttribute(new Float32Array(count*3),3));
      const many=[mesh(g,10)];
      const result=builder.geometry(many);
      await builder.finish();
      equal(result,walkGeometry(many));
      assert.equal(result.index.array.constructor,count<65535?Uint16Array:Uint32Array);
    }
    const custom=()=>y=>.7*y;
    const local=builder.geometry(items,custom);
    const wide=block.clone();
    wide.setAttribute('position',new T.BufferAttribute(new Float64Array(block.attributes.position.array),3));
    const other=[mesh(wide,3)];
    const precise=builder.geometry(other);
    await builder.finish();
    equal(local,walkGeometry(items,custom));equal(precise,walkGeometry(other));
    assert.equal(builder.stats().local,2);
    assert.equal(builder.stats().completed,8);
  }finally{builder.dispose();}
  assert.equal(live,0);
  const small=geometryBuilder({createWorker});
  equal(small.geometry(items,shadeFor));
  assert.equal(small.finish(),undefined);
  assert.equal(live,0);
  for(const name of ['workers','minVertices','timeout'])
    assert.throws(()=>geometryBuilder({[name]:0}),RangeError);

  // No late or partial result may escape a failed worker. A stalled lane
  // must release the other one, with all output rebuilt from intact inputs.
  for(const mode of ['unavailable','send','error','messageerror','short','id','timeout','dispose']){
    let calls=0;
    const work=geometryBuilder({...options,timeout:80,createWorker(){
      calls++;
      if(mode==='unavailable')throw Error('blocked');
      return {terminate(){},postMessage(data,transfer){
        const copy=structuredClone(data,{transfer});
        if(mode==='send')throw Error('postMessage');
        if(['error','messageerror'].includes(mode))queueMicrotask(()=>this['on'+mode]?.({}));
        if(['short','id'].includes(mode)){
          copy.color=copy.position.slice();
          if(mode==='short')copy.normal=copy.normal.slice(1);
          else copy.id++;
          queueMicrotask(()=>this.onmessage?.({data:copy}));
        }
      }};
    }});
    const results=[1,2,3].map(()=>work.geometry(items,shadeFor));
    const pending=work.finish();
    if(mode==='dispose')work.dispose();
    await pending;
    results.forEach(g=>equal(g));
    assert(calls<=2);assert.equal(work.stats().workers,0);
    assert.equal(work.stats().local,3);assert.equal(work.stats().completed,0);
    equal(work.geometry(items,shadeFor));
    assert(!work.finish());
  }
  console.log('Geometriepuffer, echte Transfers, 16/32 Bit, zwei Worker, Rückfall und Abbruch geprüft.');
}
