// Speculation owns raw bytes only. The normal loader takes over before
// parsing, validating the catalogue digest or touching the scene.
export function bufferPrefetch({read,bytesOf,maxBytes,maxFiles,concurrency,ttlMs,now=()=>performance.now()}){
  if(![maxBytes,maxFiles,concurrency,ttlMs].every(n=>Number.isSafeInteger(n)&&n>0)||
     ttlMs>2147483647)throw RangeError('Ungültige Vorladegrenze');
  const counts={started:0,taken:0,aborted:0,failed:0,expired:0};
  const active=new Set();
  let entries=new Map(),planned=new Map(),timer;

  function discard(entry){
    if(entry.controller&&!entry.ready){
      counts.aborted++;
      entry.controller.abort();
    }
  }
  function expire(){
    const time=now();
    for(const [name,entry] of entries){
      if(entry.until>time)continue;
      entries.delete(name);
      counts.expired++;
      discard(entry);
    }
  }
  function schedule(){
    clearTimeout(timer);
    let first=Infinity;
    for(const entry of entries.values())first=Math.min(first,entry.until);
    if(first<Infinity)timer=setTimeout(()=>{expire();schedule();},Math.max(0,first-now()));
  }
  async function fetchBytes({name,size,controller}){
    try{
      const buffer=await read(name,controller.signal);
      if(!controller.signal.aborted&&buffer instanceof ArrayBuffer&&buffer.byteLength===size)return buffer;
    }catch{
      // The foreground loader can retry a miss at normal priority.
    }
  }
  function pump(){
    // Aborting a request need not settle it synchronously. Count even
    // retiring readers until they really finish, including rapid turns.
    expire();
    if(!entries.size){clearTimeout(timer);return;}
    let files=active.size,bytes=0;
    for(const entry of active)bytes+=entry.size;
    for(const entry of entries.values())if(entry.ready){files++;bytes+=entry.size;}
    for(const entry of entries.values()){
      if(entry.promise)continue;
      if(active.size>=concurrency||files>=maxFiles||entry.size>maxBytes-bytes)break;
      files++;bytes+=entry.size;
      entry.controller=new AbortController();
      active.add(entry);counts.started++;
      entry.promise=fetchBytes(entry).then(buffer=>{
        active.delete(entry);
        if(!buffer&&!entry.controller.signal.aborted)counts.failed++;
        if(entries.get(entry.name)===entry){
          if(buffer)entry.ready=true;
          else entries.delete(entry.name);
        }
        pump();
        return buffer;
      });
    }
  }
  function plan(names){
    expire();
    const selected=new Map(),next=new Map();
    let left=maxBytes;
    // Keep eligible transfers across intermediate frames. Catalogue order
    // can otherwise evict a file just before it enters the foreground.
    const candidates=new Set(names);
    const retained=[...entries.keys()].filter(name=>entries.get(name).promise&&candidates.has(name));
    for(const name of [...retained,...candidates]){
      if(selected.size>=maxFiles||!left)break;
      if(selected.has(name))continue;
      const size=bytesOf(name);
      if(!Number.isSafeInteger(size)||size<=0||size>left)continue;
      selected.set(name,size);
      left-=size;
      // Keep the selection even after failure, expiry or handoff. Retrying
      // on every frame would repeatedly fetch the same unused file.
      if(planned.get(name)!==size)next.set(name,{name,size,until:now()+ttlMs});
      else if(entries.has(name))next.set(name,entries.get(name));
    }
    // A turn back can reuse a finished file. Keep it only in otherwise
    // empty space, never extend its deadline or continue an obsolete read.
    for(const [name,entry] of entries){
      if(next.get(name)===entry)continue;
      if(entry.ready&&!candidates.has(name)&&selected.size<maxFiles&&entry.size<=left){
        selected.set(name,entry.size);
        next.set(name,entry);
        left-=entry.size;
      }else discard(entry);
    }
    entries=next;
    planned=selected;
    schedule();
    pump();
  }
  function take(name){
    expire();
    const entry=entries.get(name);
    if(!entry)return;
    entries.delete(name);
    if(entry.promise)counts.taken++;
    if(!entries.size)clearTimeout(timer);
    // A queued file belongs to the foreground now. Never start a second
    // fetch after reporting a synchronous miss.
    return entry.promise;
  }
  function stats(){
    let bytes=0,queued=0,running=0,ready=0;
    for(const entry of entries.values()){
      bytes+=entry.size;
      if(entry.ready)ready++;
      else if(entry.promise)running++;
      else queued++;
    }
    return {files:entries.size,bytes,queued,running,ready,...counts};
  }
  function clear(){
    for(const entry of entries.values())discard(entry);
    entries.clear();planned.clear();clearTimeout(timer);
  }
  return {plan,take,clear,stats};
}
