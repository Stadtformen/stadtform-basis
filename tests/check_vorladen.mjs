import {strict as assert} from 'node:assert';
import {mock} from 'node:test';
import {setImmediate as settle} from 'node:timers/promises';
import {bufferPrefetch} from '../js/vorladen.js';

// Detached readers may finish long after abort(). Keep the transport
// manually controlled to make even out-of-order completions repeatable.
let time=0;
const defaults={maxFiles:3,maxBytes:12,concurrency:2,ttlMs:100,now:()=>time,bytesOf:()=>4};
function fixture(options={}){
  const reads=[];
  function read(name,signal){
    const request={name,signal,...Promise.withResolvers()};
    reads.push(request);
    return request.promise;
  }
  const cache=bufferPrefetch({...defaults,read,...options});
  const names=()=>reads.map(r=>r.name);
  return {...cache,reads,names};
}

for(const bad of [{maxFiles:0},{concurrency:1.5},{maxBytes:Infinity},{ttlMs:-1}]){
  assert.throws(()=>fixture(bad),RangeError);
}
mock.timers.enable({apis:['setTimeout']});
function advance(ms){time+=ms;mock.timers.tick(ms);}
try{
  // Invalid, duplicate and oversized entries do not consume a reservation.
  const sizes={A:7,B:6,C:3,D:2,E:1,zero:0,negative:-1,odd:1.5,big:13};
  const q=fixture({bytesOf:name=>sizes[name]});
  const items=['unknown','zero','negative','odd','big','A','A','B','C','D','E'];
  q.plan(items);
  assert.deepEqual(q.names(),['A','C']);
  assert.deepEqual(q.stats(),{files:3,bytes:12,queued:1,running:2,ready:0,
    started:2,taken:0,aborted:0,failed:0,expired:0});
  assert.equal(q.take('B'),undefined);
  assert.equal(q.take('D'),undefined);
  const a=new ArrayBuffer(7),c=new ArrayBuffer(3);
  q.reads[0].resolve(a);
  await settle();
  q.plan(items);
  assert.equal(q.stats().ready,1);
  assert.equal(q.stats().bytes,10);
  assert.equal(await q.take('A'),a);
  assert.equal(q.take('A'),undefined);
  const pending=q.take('C');
  q.clear();
  advance(200);
  assert.equal(q.reads[1].signal.aborted,false);
  q.reads[1].resolve(c);
  assert.equal(await pending,c);
  assert.deepEqual(q.names(),['A','C']);
  assert.equal(q.stats().taken,2);
  assert.equal(q.stats().files,0);

  // A new plan replaces queued priority, preserving shared work and data.
  const p=fixture({concurrency:1,maxBytes:24});
  p.plan(['A','B','C','D']);
  assert.equal(p.stats().files,3);
  p.plan(['A','C','B']);
  p.reads[0].resolve(new ArrayBuffer(4));
  await settle();
  assert.deepEqual(p.names(),['A','C']);
  p.plan(['A','D','B']);
  assert.ok(p.reads[1].signal.aborted);
  assert.equal(p.stats().ready,1);
  p.plan(['C','A','B']);
  assert.deepEqual(p.names(),['A','C']);
  p.reads[1].resolve(new ArrayBuffer(4));
  await settle();
  assert.deepEqual(p.names(),['A','C','C']);
  const fresh=p.take('C'),newBytes=new ArrayBuffer(4);
  p.reads[2].resolve(newBytes);
  assert.equal(await fresh,newBytes);
  assert.deepEqual(p.names(),['A','C','C','B']);
  p.clear();
  assert.ok(p.reads[3].signal.aborted);
  p.reads[3].reject(Error('aborted'));
  await settle();
  assert.equal(p.stats().aborted,2);
  assert.equal(p.stats().failed,0);

  // Do not evict an imminent hit when the next frame adds a candidate
  // earlier in catalogue order. A reversal may use ready bytes in spare space.
  const pan=fixture({maxFiles:2});
  pan.plan(['A','B']);
  pan.reads[0].resolve(new ArrayBuffer(4));
  await settle();
  pan.plan(['C','A','B']);
  assert.deepEqual(pan.names(),['A','B']);
  assert.ok(!pan.reads[1].signal.aborted);
  pan.plan(['C']);
  assert.ok(pan.reads[1].signal.aborted);
  assert.equal(pan.stats().ready,1);
  pan.reads[1].reject(Error('obsolete'));
  await settle();
  assert.equal((await pan.take('A')).byteLength,4);
  pan.clear();
  assert.equal(pan.stats().bytes,0);
  pan.reads[2].reject(Error('cleared'));
  await settle();
  let length=5;
  const resized=fixture({bytesOf:()=>length});
  resized.plan(['file']);
  length=6;
  resized.plan(['file']);
  assert.ok(resized.reads[0].signal.aborted);
  resized.reads[0].resolve(new ArrayBuffer(5));
  resized.reads[1].resolve(new ArrayBuffer(6));
  await settle();
  assert.equal((await resized.take('file')).byteLength,6);

  // Old work occupies its byte budget even when a transport ignores abort.
  const b=fixture({bytesOf:name=>name==='old'?10:4});
  b.plan(['old']);
  for(let i=0;i<30;i++)b.plan([String(i),'other']);
  assert.deepEqual(b.names(),['old']);
  assert.equal(b.stats().aborted,1);
  b.reads[0].resolve(new ArrayBuffer(10));
  await settle();
  assert.deepEqual(b.names(),['old','29','other']);
  b.reads[1].resolve(new ArrayBuffer(3));
  b.reads[2].resolve(new Uint8Array(4));
  await settle();
  assert.equal(b.stats().failed,2);
  assert.equal(b.stats().bytes,0);
  b.plan(['29','other']);
  assert.equal(b.stats().started,3);
  b.plan([]);
  b.plan(['29']);
  assert.equal(b.stats().started,4);
  const wrong=b.take('29');
  b.reads[3].resolve(new ArrayBuffer(5));
  assert.equal(await wrong,undefined);

  // Both synchronous and asynchronous failures fall through to foreground.
  const fail=fixture({read:name=>{
    if(name==='sync')throw Error('offline');
    return Promise.reject(Error('offline'));
  }});
  fail.plan(['sync','async']);
  const missed=fail.take('async');
  assert.equal(await missed,undefined);
  assert.equal(fail.take('sync'),undefined);
  for(let i=0;i<20;i++)fail.plan(['sync','async']);
  assert.equal(fail.stats().failed,2);
  assert.equal(fail.stats().started,2);
  fail.clear();
  fail.plan(['sync']);
  await settle();
  assert.equal(fail.stats().failed,3);

  // The timer expires ready, running and queued files without another
  // frame. Repeated predictions do not extend their lifetime indefinitely.
  const idle=fixture({concurrency:1});
  idle.plan(['A','B','C']);
  idle.reads[0].resolve(new ArrayBuffer(4));
  await settle();
  advance(99);
  idle.plan(['A','B','C']);
  assert.ok(!idle.reads[1].signal.aborted);
  advance(1);
  assert.ok(idle.reads[1].signal.aborted);
  assert.equal(idle.stats().expired,3);
  assert.equal(idle.stats().bytes,0);
  idle.reads[1].resolve(new ArrayBuffer(4));
  await settle();
  idle.plan(['A','B','C']);
  assert.deepEqual(idle.names(),['A','B']);
  idle.clear();
  idle.plan(['C']);
  advance(40);
  idle.plan(['C','D']);
  advance(60);
  assert.equal(idle.stats().files,1);
  assert.ok(idle.reads[2].signal.aborted);
  idle.reads[2].reject(Error('expired'));
  await settle();
  assert.deepEqual(idle.names(),['A','B','C','D']);
  advance(40);
  assert.ok(idle.reads[3].signal.aborted);
  idle.reads[3].reject(Error('expired'));
  await settle();
  assert.equal(idle.stats().expired,5);
}finally{
  mock.timers.reset();
}
console.log('Vorladen: Grenzen, Priorität, Übernahme, Abbruch, Fehler und Ablauf geprüft');
