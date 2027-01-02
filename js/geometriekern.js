// Workers have no document import map. Both callers supply the same Three.js
// math implementation. Keep the shading height in double precision until the
// very last write, including for mirrored or non-uniform transforms.
export function vertexWriter(T,{position,normal,color}){
  const vec=new T.Vector3(),matrix=new T.Matrix3();
  return (pos,norm,first,count,shift,world,rgb,shadeAt)=>{
    matrix.getNormalMatrix(world);
    for(let i=0;i<count;i++){
      const start=3*(shift+i);
      vec.fromBufferAttribute(pos,first+i).applyMatrix4(world).toArray(position,start);
      const shade=shadeAt?shadeAt(vec.y):1;
      vec.fromBufferAttribute(norm,first+i).applyNormalMatrix(matrix).toArray(normal,start);
      color[start]=rgb.r*shade;color[start+1]=rgb.g*shade;color[start+2]=rgb.b*shade;
    }
  };
}

// A row holds the world matrix, linear RGB, optional shade slot, vertex
// count and index count (-1 for a non-indexed mesh). No scene references.
export const rowSize=22;
export function transformBuffers(T,{rows,position,normal,index},shades){
  const color=new Float32Array(position.length);
  const write=vertexWriter(T,{position,normal,color});
  const p=new T.BufferAttribute(position,3),n=new T.BufferAttribute(normal,3);
  const world=new T.Matrix4(),rgb=new T.Color();
  let shift=0,offset=0;
  for(let row=0;row<rows.length;row+=rowSize){
    world.fromArray(rows,row);
    rgb.fromArray(rows,row+16);
    const slot=rows[row+19],count=rows[row+20],indices=rows[row+21];
    if(slot!==-1&&!shades[slot])throw Error('Missing vertex shade');
    write(p,n,shift,count,shift,world,rgb,shades[slot]);
    if(indices<0){
      for(let i=0;i<count;i++)index[offset++]=shift+i;
    }else{
      for(let i=0;i<indices;i++)index[offset+i]+=shift;
      offset+=indices;
    }
    shift+=count;
  }
  return {position,normal,color,index};
}

export function geometryWorker(T,shades=[]){
  return ({data})=>{
    const buffers=transformBuffers(T,data,shades);
    globalThis.postMessage({id:data.id,...buffers},Object.values(buffers).map(a=>a.buffer));
  };
}
