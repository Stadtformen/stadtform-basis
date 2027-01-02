// Static walk model, independent of Three.js, drawable meshes and materials.
// All coordinates are the original transformed JS doubles. The triangle
// order matters for floors of equal height and the first contact on a wall.
// Bump when changing the layout, coordinate conventions or walk rules.
export const collisionVersion=1;
export const radius=.28;
export const cell=3;
export const cellStride=10000;
const key=(x,z)=>Math.floor(x/cell)*cellStride+Math.floor(z/cell);

export function collisionBuilder(){
  const vertices=[],faces=[],roles=[null],cells=new Map();
  const ids=new Map();
  let references=0;
  function vertex(p){
    // Reuse sharp edges split by material or normal in the drawing. A hash
    // collision may lose a reuse opportunity but never changes a coordinate.
    const [x,y,z]=p,hash=x+z*.37+y*.19;
    const i=ids.get(hash);
    if(i!==undefined && Object.is(vertices[i],x) && Object.is(vertices[i+1],y) && Object.is(vertices[i+2],z))return i;
    const offset=vertices.length;
    ids.set(hash,offset);vertices.push(x,y,z);
    return offset;
  }
  function add(a,b,c,role,source){
    // A synthetic walk_box may have a floor role without a source name.
    // Preserve this distinction even when a named floor uses the same role.
    let tag=role===null?0:roles.findIndex(r=>r?.role===role && r.source===source);
    if(tag<0)tag=roles.push({role,source})-1;
    const offset=faces.length;
    faces.push(vertex(a),vertex(b),vertex(c),tag);
    const pad=role===null?radius:0;
    const x0=Math.floor((Math.min(a[0],b[0],c[0])-pad)/cell),x1=Math.floor((Math.max(a[0],b[0],c[0])+pad)/cell);
    const z0=Math.floor((Math.min(a[2],b[2],c[2])-pad)/cell),z1=Math.floor((Math.max(a[2],b[2],c[2])+pad)/cell);
    for(let i=x0;i<=x1;i++)for(let j=z0;j<=z1;j++){
      const id=i*cellStride+j;
      if(!cells.has(id))cells.set(id,[]);
      cells.get(id).push(offset);
      references++;
    }
  }
  function finish(){
    // One transferable buffer. The aligned header describes the tables in
    // order: Float64 XYZ, Uint32 corners + floor tag, signed cell keys with
    // offsets, and Uint32 face references. Tag zero is a wall.
    const header=new TextEncoder().encode(JSON.stringify({version:collisionVersion,roles,
      xyz:vertices.length,indices:faces.length,tiles:cells.size,refs:references}));
    const start=Math.ceil((4+header.length)/8)*8;
    const buffer=new ArrayBuffer(start+vertices.length*8+(faces.length+cells.size*2+references)*4);
    new Uint32Array(buffer,0,1)[0]=header.length;
    new Uint8Array(buffer,4,header.length).set(header);
    const model=readCollision(buffer);
    model.points.set(vertices);model.faces.set(faces);
    let at=0,k=0;
    for(const id of [...cells.keys()].sort((a,b)=>a-b)){
      const list=cells.get(id);
      model.tiles[k++]=id;model.tiles[k++]=at;
      model.refs.set(list,at);at+=list.length;
    }
    return model;
  }
  return {add,finish};
}

export function readCollision(buffer){
  const n=new Uint32Array(buffer,0,1)[0];
  const {version,roles,xyz,indices,tiles,refs}=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,n)));
  const start=Math.ceil((4+n)/8)*8;
  if(version!==collisionVersion || !Array.isArray(roles) || roles[0]!==null ||
     ![xyz,indices,tiles,refs].every(v=>Number.isSafeInteger(v)&&v>=0) || xyz%3 || indices%4 ||
     start+xyz*8+(indices+tiles*2+refs)*4!==buffer.byteLength)throw Error('Ungültiges Kollisionsmodell');
  const data=start+xyz*8;
  return {buffer,roles,points:new Float64Array(buffer,start,xyz),faces:new Uint32Array(buffer,data,indices),
    tiles:new Int32Array(buffer,data+indices*4,tiles*2),refs:new Uint32Array(buffer,data+(indices+tiles*2)*4,refs)};
}

function triangle({faces,points},j){
  const u=faces[j],v=faces[j+1],w=faces[j+2];
  const a=[points[u],points[u+1],points[u+2]];
  const b=[points[v],points[v+1],points[v+2]];
  const c=[points[w],points[w+1],points[w+2]];
  const bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2];
  return {a,b,c,bx,bz,cx,cz,det:bx*cz-bz*cx};
}

function appendCell(model,id,tile){
  const {tiles,refs,faces,roles,points:p}=model;
  if(!tiles.length || id<tiles[0] || id>tiles[tiles.length-2])return;
  let lo=0,hi=tiles.length/2;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(tiles[2*mid]<id)lo=mid+1;else hi=mid;
  }
  if(tiles[2*lo]!==id)return;
  const start=tiles[2*lo+1],end=tiles[2*lo+3]??refs.length;
  // Detailed facades can contribute thousands of faces to one cell. Test
  // their bounds in a flat array before expanding any obstacle triangles.
  const walls=new Float64Array((end-start)*7);
  let count=0;
  for(let i=start;i<end;i++){
    const j=refs[i],tag=roles[faces[j+3]],a=faces[j],b=faces[j+1],c=faces[j+2];
    const x0=Math.min(p[a],p[b],p[c]),x1=Math.max(p[a],p[b],p[c]);
    const z0=Math.min(p[a+2],p[b+2],p[c+2]),z1=Math.max(p[a+2],p[b+2],p[c+2]);
    if(tag!==null){
      const f=triangle(model,j);
      f.x0=x0;f.x1=x1;f.z0=z0;f.z1=z1;f.role=tag.role;f.source=tag.source;
      tile.floors.push(f);
    }else{
      walls[count++]=x0-radius;walls[count++]=x1+radius;
      walls[count++]=z0-radius;walls[count++]=z1+radius;
      walls[count++]=Math.min(p[a+1],p[b+1],p[c+1]);
      walls[count++]=Math.max(p[a+1],p[b+1],p[c+1]);
      walls[count++]=j;
    }
  }
  if(count)tile.walls.push({model,walls,count});
}

export function blocked(tile,x,y,z,contact,hit){
  for(const {model,walls,count} of tile.walls){
    for(let i=0;i<count;i+=7){
      if(x<walls[i] || x>walls[i+1] || z<walls[i+2] || z>walls[i+3] ||
         walls[i+5]<y+.16 || walls[i+4]>y+1.84)continue;
      if(hit(triangle(model,walls[i+6]),x,z,contact))return true;
    }
  }
  return false;
}

// Only expand the cells under recent footsteps. A late neighbour can add
// a floor or wall to a previously visited (even empty) cell.
export function collisionGrid(){
  const active=[],recent=new Map();
  let faces=0,bytes=0;
  function attach(model,order=Infinity){
    if(!model.faces.length)return;
    // A tile loaded late may precede an existing floor of equal height.
    let i=active.length;
    while(i&&active[i-1].order>order)i--;
    active.splice(i,0,{model,order});
    faces+=model.faces.length/4;bytes+=model.buffer.byteLength;
    recent.clear();
  }
  function at(x,z){
    const id=key(x,z);
    if(recent.has(id))return recent.get(id);
    const tile={floors:[],walls:[]};
    for(const {model} of active)appendCell(model,id,tile);
    if(recent.size===16)recent.delete(recent.keys().next().value);
    recent.set(id,tile);
    return tile;
  }
  return {attach,at,get faces(){return faces;},get bytes(){return bytes;}};
}

// An interrupted replacement of dist, a hand-edited GLB or another variant
// must never put an invisible wall into the scene. The caller rebuilds that
// one model from the same GLB if either file or its coordinate frame differs.
async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}

// Validate the scene while the original buffer is available. The ticket
// contains only the locator and checksum, never the GLB or its parsed scene.
export async function collisionSource(walking,entry,glb,offset){
  if(!entry || walking?.version!==collisionVersion || walking.compression!=='gzip' ||
     walking.offset_xz_m?.[0]!==offset.x || walking.offset_xz_m?.[1]!==offset.z ||
     !globalThis.crypto?.subtle || !globalThis.DecompressionStream)return;
  try{
    if(await digest(glb)!==entry.glb_sha256)return;
    return {file:entry.file,sha256:entry.sha256};
  }catch{
    return;
  }
}

export async function fetchCollision(source,request=fetch){
  if(!source)return;
  try{
    const response=await request(source.file);
    if(!response.ok)return;
    const bytes=await response.arrayBuffer();
    if(await digest(bytes)!==source.sha256)return;
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return readCollision(await new Response(stream).arrayBuffer());
  }catch{
    return;
  }
}

// Existing callers may still need both parts at the same time.
export async function loadCollision(walking,entry,glb,offset,request=fetch){
  return fetchCollision(await collisionSource(walking,entry,glb,offset),request);
}
