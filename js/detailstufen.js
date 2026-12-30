// Lossless, view-dependent triangle subsets for dense surface details.
// Units here are physical framebuffer pixels, not CSS pixels or map tiles.
import {GLBufferAttribute,Matrix4,REVISION,Vector4} from 'three';
import {samplePattern} from './abtastung.js';

// The middle level only considers the finest details (up to 30 cm).
// The far level admits larger details up to 1.5 m. Both require the
// projected box to miss every sample before removing a group.
const middleSize=.30,farSize=1.5,nearPixels=4;
const movingLimit=3*1000000; // up to one million source triangles per moving frame
const step=3*16, stride=7; // index offset, centre and three half extents
// Store bounds only for compact groups. A group can contain unrelated faces:
// a loose box retains extra triangles and never joins or moves their vertices.
export function detailBounds(g){
  const q=g.index.array,p=g.attributes.position.array;
  const boxes=new Float32Array(stride*Math.floor(q.length/step));
  let n=0;
  for(let i=0;i+step<=q.length;i+=step){
    let a=Infinity,b=a,c=a,x=-a,y=x,z=x;
    for(let j=i;j<i+step;j++){
      const v=q[j]*3,u=p[v],w=p[v+1],t=p[v+2];
      a=Math.min(a,u);b=Math.min(b,w);c=Math.min(c,t);
      x=Math.max(x,u);y=Math.max(y,w);z=Math.max(z,t);
    }
    if(Math.max(x-a,y-b,z-c)>farSize||Math.max(x,y,z,-a,-b,-c)>8192)continue;
    boxes[n++]=i;
    boxes[n++]=(a+x)/2;boxes[n++]=(b+y)/2;boxes[n++]=(c+z)/2;
    boxes[n++]=(x-a)/2;boxes[n++]=(y-b)/2;boxes[n++]=(z-c)/2;
  }
  if(n*step<stride*q.length*.28)return;
  return n===boxes.length?boxes:boxes.slice(0,n);
}

// Projection of the entire box, including the range of perspective divisors.
// Use a margin for Float32 matrix arithmetic in the city's metre coordinates.
// Level selection uses projected pixels per metre, so zoom and device pixel
// ratio count, even in an orthographic view. Near details always stay intact.
export function detailMask(matrix,width,height,pattern){
  const m=matrix.elements,sx=width/2,sy=height/2,{points,pad}=pattern;
  const ax=Math.abs(m[0]),bx=Math.abs(m[4]),cx=Math.abs(m[8]);
  const ay=Math.abs(m[1]),by=Math.abs(m[5]),cy=Math.abs(m[9]);
  const aw=Math.abs(m[3]),bw=Math.abs(m[7]),cw=Math.abs(m[11]);
  const scale=Math.max(sx*Math.hypot(ax,bx,cx),sy*Math.hypot(ay,by,cy));
  return (boxes,i)=>{
    const x=boxes[i+1],y=boxes[i+2],z=boxes[i+3];
    const a=boxes[i+4]+.01,b=boxes[i+5]+.01,c=boxes[i+6]+.01;
    const w=m[3]*x+m[7]*y+m[11]*z+m[15],dw=aw*a+bw*b+cw*c;
    if(!(w>dw) || scale>nearPixels*(w-dw))return 0;
    const distant=scale*farSize<=w-dw;
    if(!distant&&2*Math.max(boxes[i+4],boxes[i+5],boxes[i+6])>middleSize)return 0;
    const u=(m[0]*x+m[4]*y+m[8]*z+m[12])/w;
    const v=(m[1]*x+m[5]*y+m[9]*z+m[13])/w;
    const rx=sx*(ax*a+bx*b+cx*c+Math.abs(u)*dw)/(w-dw);
    const ry=sy*(ay*a+by*b+cy*c+Math.abs(v)*dw)/(w-dw);
    if(!(Math.max(rx,ry)<.5 && Math.abs(u)<=1 && Math.abs(v)<=1))return 0;
    const px=sx*(1+u),py=sy*(1+v),fx=px-Math.floor(px),fy=py-Math.floor(py);
    for(let j=0;j<points.length;j+=2){
      const dx=Math.abs(fx-points[j]),dy=Math.abs(fy-points[j+1]);
      const hitX=Math.min(dx,1-dx)<=rx+pad,hitY=Math.min(dy,1-dy)<=ry+pad;
      if(hitX&&hitY)return 0;
    }
    return distant?2:1;
  };
}

function firstBox(boxes,offset){
  let a=0,b=boxes.length/stride;
  while(a<b){
    const mid=(a+b)>>>1;
    if(boxes[stride*mid]<offset)a=mid+1;else b=mid;
  }
  return a;
}

// The existing frustum test supplies ordered [start,count] pairs. Inspect
// only these spans, even for the walk's very large, widely scattered batches.
// A compacted index concatenates the survivors in the same order.
function simplify(entry,clip,width,height,pattern,spans,scratch,upload){
  entry.pattern=pattern;entry.clip.copy(clip);
  entry.active=false;
  const {boxes,q,levels}=entry;
  const level=detailMask(clip,width,height,pattern);
  let count=0,middle=0,far=0;
  for(let k=0;k<spans.length;k+=2){
    const start=spans[k],end=start+spans[k+1];
    count+=end-start;
    for(let n=firstBox(boxes,start);n<levels.length&&boxes[n*stride]<end;n++){
      const l=levels[n]=level(boxes,n*stride);
      if(l===1)middle+=step;else if(l===2)far+=step;
    }
  }
  // An extra index and its upload are only worthwhile for a substantial cut.
  if(middle+far<count*.08)return;
  const src=q.array;
  const data=scratch(entry.p.count<65535?Uint16Array:Uint32Array,count-middle-far);
  let out=0;
  for(let k=0;k<spans.length;k+=2){
    let from=spans[k];
    const end=from+spans[k+1];
    for(let n=firstBox(boxes,from);n<levels.length&&boxes[n*stride]<end;n++){
      if(!levels[n])continue;
      const start=boxes[n*stride];
      for(;from<start;from++)data[out++]=src[from];
      from+=step;
    }
    for(;from<end;from++)data[out++]=src[from];
  }
  upload(data);
  entry.middle=middle/3;entry.far=far/3;
  entry.active=true;
}

// A private element buffer shares the original geometry's vertex bindings.
// Restore the bound VAO's index immediately. The next Three draw selects
// its own index, including on the next shadow pass and after an F3 switch.
function uploadIndex(gl,g,entry,data,copyBinding){
  const buffer=entry.attribute?.buffer??gl.createBuffer();
  if(!buffer)throw Error('Kein Indexpuffer verfügbar');
  // Do not change the active VAO on subsequent updates.
  const target=entry.attribute?gl.COPY_WRITE_BUFFER:gl.ELEMENT_ARRAY_BUFFER;
  const previous=entry.attribute?copyBinding():gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
  try{
    gl.bindBuffer(target,buffer);
    gl.bufferData(target,data,gl.DYNAMIC_DRAW);
  }catch(error){
    if(!entry.attribute)gl.deleteBuffer(buffer);
    throw error;
  }finally{gl.bindBuffer(target,previous);}
  if(!entry.attribute){
    const size=data.BYTES_PER_ELEMENT;
    entry.attribute=new GLBufferAttribute(buffer,size===2?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT,1,size,data.length);
    entry.geometry=Object.create(g,{index:{value:entry.attribute}});
  }else entry.attribute.setCount(data.length);
}

export function detailLevels(renderer,block){
  if(REVISION!=='180'||!renderer.isWebGLRenderer||!renderer.getViewport||!renderer.getContext||block%step)return;
  const gl=renderer.getContext(),viewport=new Vector4(),clip=new Matrix4(),cache=new WeakMap();
  // Share the CPU upload space across meshes, with a bounded high-water mark.
  const buffers=new Map();
  function scratch(Type,length){
    if(length>2**20)return new Type(length);
    let data=buffers.get(Type);
    if(!data||data.length<length){
      data=new Type(2**Math.ceil(Math.log2(Math.max(1,length))));
      buffers.set(Type,data);
    }
    return data.subarray(0,length);
  }
  const lastView=new Matrix4(),lastProjection=new Matrix4();
  let lastCamera,generation=0,pattern,width,height;
  renderer.domElement.addEventListener('webglcontextrestored',()=>{generation++;width=0;});
  function release(entry){
    if(entry.attribute&&entry.generation===generation)gl.deleteBuffer(entry.attribute.buffer);
    entry.attribute=entry.geometry=null;entry.active=false;
  }
  return function prepare(camera,scene){
    if(scene.overrideMaterial||camera.isArrayCamera||renderer.xr?.isPresenting||renderer.clippingPlanes?.length||
       renderer.getScissorTest()||!renderer.autoClear||!renderer.autoClearColor)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).round();
    if(viewport.x||viewport.y||viewport.z!==w||viewport.w!==h)return;
    if(w!==width||h!==height){
      width=w;height=h;
      pattern=null;
      try{pattern=samplePattern(renderer,w,h);}
      catch(error){console.warn('Abtastmuster nicht verfügbar.',error);}
    }
    if(!pattern)return;
    let remaining,previous;
    function copyBinding(){
      if(previous===undefined)previous=gl.getParameter(gl.COPY_WRITE_BUFFER_BINDING);
      return previous;
    }
    return function select(obj,g,mat,spans){
      if(!mat.depthWrite||!mat.depthTest||mat.alphaTest||mat.alphaHash||mat.stencilWrite||
         mat.clippingPlanes||mat.polygonOffset||!mat.colorWrite||g.isInstancedBufferGeometry)return;
      const {position:p}=g.attributes,q=g.index;
      if(!(q.array instanceof Uint16Array||q.array instanceof Uint32Array)||q.count>2**24)return;
      clip.multiplyMatrices(camera.projectionMatrix,obj.modelViewMatrix);
      const m=clip.elements;
      if(g.boundingSphere){
        const {center:c,radius}=g.boundingSphere;
        const farW=m[3]*c.x+m[7]*c.y+m[11]*c.z+m[15]+radius*Math.hypot(m[3],m[7],m[11]);
        if(w*Math.hypot(m[0],m[4],m[8])>2*nearPixels*farW||h*Math.hypot(m[1],m[5],m[9])>2*nearPixels*farW)return;
      }
      // Three updates the camera inside render(). Only compare poses here,
      // when the first eligible draw has the correct matrix for this frame.
      if(remaining===undefined){
        const moved=lastCamera===camera && (!lastView.equals(camera.matrixWorldInverse) ||
          !lastProjection.equals(camera.projectionMatrix));
        lastView.copy(camera.matrixWorldInverse);lastProjection.copy(camera.projectionMatrix);
        lastCamera=camera;remaining=moved?movingLimit:Infinity;
      }
      let entry=cache.get(g);
      const changed=!entry||entry.p!==p||entry.q!==q||entry.pv!==p.version||entry.qv!==q.version;
      if(!changed){
        if(!entry.boxes||entry.owner!==obj.id||entry.disabled)return;
        // A new calibration also invalidates a previous result at the same
        // resolution, e.g. after changing displays or restoring the context.
        if(entry.pattern===pattern && entry.clip.equals(clip))return entry.active?entry:undefined;
      }
      // A stale subset can never be reused at another pose. Beyond the
      // movement budget keep the original, in exactly the same draw order.
      if(q.count>remaining)return;
      remaining-=q.count;
      if(changed){
        if(!entry)g.addEventListener('dispose',function dispose(){
          release(cache.get(g));cache.delete(g);g.removeEventListener('dispose',dispose);
        });
        else release(entry);
        const boxes=detailBounds(g);
        entry={p,q,pv:p.version,qv:q.version,owner:obj.id,generation,boxes,
          levels:boxes&&new Uint8Array(boxes.length/stride),clip:new Matrix4()};
        cache.set(g,entry);
        if(!boxes)return;
      }
      if(entry.generation!==generation){release(entry);entry.generation=generation;}
      try{
        simplify(entry,clip,w,h,pattern,spans,scratch,data=>uploadIndex(gl,g,entry,data,copyBinding));
      }catch(error){
        release(entry);entry.disabled=true;
        console.warn('Volle Detailstufe bleibt aktiv.',error);
      }
      if(entry.active)return entry;
    };
  };
}
