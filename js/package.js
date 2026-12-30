// Join the generator's own uncompressed, single-buffer GLBs. Preserve all
// node transforms, shared mesh references and extras. The display camera,
// map and renderer never enter the exported model.
export function combine(files,prepare) {
  if(!files.length) throw Error('Keine Ebene sichtbar');
  if(files.length===1) return files[0];
  const parts=[];
  const out={scene:0,scenes:[{nodes:[]}],buffers:[{byteLength:0}],nodes:[],meshes:[],
             materials:[],accessors:[],bufferViews:[]};
  for(const file of files) {
    const header=new DataView(file);
    const size=header.getUint32(12,true);
    const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(file,20,size)));
    if(doc.buffers.length!==1||doc.images||doc.skins||doc.animations||doc.extensionsUsed)
      throw Error('Nicht unterstützte GLB-Struktur');
    const binary=new Uint8Array(file,28+size);
    prepare?.(doc);
    parts.push(binary);
    out.asset=doc.asset;
    const n=out.nodes.length, m=out.meshes.length, a=out.accessors.length;
    const v=out.bufferViews.length, t=out.materials.length;
    for(const root of doc.scenes[doc.scene].nodes) out.scenes[0].nodes.push(root+n);
    for(const node of doc.nodes) {
      if(node.mesh!==undefined) node.mesh+=m;
      if(node.children)node.children=node.children.map(id=>id+n);
      out.nodes.push(node);
    }
    for(const mesh of doc.meshes) {
      for(const p of mesh.primitives){
        p.indices+=a;
        for(const key in p.attributes)p.attributes[key]+=a;
        p.material+=t;
      }
      out.meshes.push(mesh);
    }
    for(const accessor of doc.accessors){
      accessor.bufferView+=v;
      out.accessors.push(accessor);
    }
    for(const view of doc.bufferViews){
      view.byteOffset+=out.buffers[0].byteLength;
      out.bufferViews.push(view);
    }
    out.materials.push(...doc.materials);
    out.buffers[0].byteLength+=binary.length;
  }
  const bytes=new TextEncoder().encode(JSON.stringify(out));
  const size=Math.ceil(bytes.length/4)*4, bin=out.buffers[0].byteLength;
  const data=new Uint8Array(28+size+bin);
  const header=new DataView(data.buffer);
  [0x46546c67,2,data.length,size,0x4e4f534a].forEach((value,i)=>header.setUint32(4*i,value,true));
  data.fill(32,20,20+size);data.set(bytes,20);
  header.setUint32(20+size,bin,true);header.setUint32(24+size,0x004e4942,true);
  let offset=28+size;
  for(const part of parts){data.set(part,offset);offset+=part.length;}
  return data.buffer;
}

// Remove selected leaves and their private resources. Buffer views
// keep their original byte offsets into the source chunk.
export function omitLeaves(doc,exclude){
  function keep(table,indices){
    const map=new Map();
    doc[table]=doc[table].filter((_,i)=>{
      if(!indices.has(i))return false;
      map.set(i,map.size);
      return true;
    });
    return i=>map.get(i);
  }
  const id=keep('nodes',new Set(doc.nodes.flatMap((n,i)=>exclude(n)?[]:[i])));
  for(const s of doc.scenes)s.nodes=s.nodes.map(id);
  const mesh=keep('meshes',new Set(doc.nodes.map(n=>n.mesh)));
  for(const n of doc.nodes){
    if(n.children)n.children=n.children.map(id).filter(i=>i!=null);
    if(n.mesh!=null)n.mesh=mesh(n.mesh);
  }
  const parts=doc.meshes.flatMap(m=>m.primitives);
  const material=keep('materials',new Set(parts.map(p=>p.material)));
  const index=keep('accessors',new Set(parts.flatMap(p=>[p.indices,...Object.values(p.attributes)])));
  for(const p of parts){
    p.material=material(p.material);
    p.indices=index(p.indices);
    for(const k of Object.keys(p.attributes))p.attributes[k]=index(p.attributes[k]);
  }
  const view=keep('bufferViews',new Set(doc.accessors.map(a=>a.bufferView)));
  for(const a of doc.accessors)a.bufferView=view(a.bufferView);
}
