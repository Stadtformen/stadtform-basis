// World-space collision geometry and walking. The same rules are used by
// the offline compiler, the browser fallback and directly indexed meshes.
import {collisionBuilder,collisionGrid,blocked,radius} from './kollision.js';

function distance2(x,z,a,b,nearest){
  const dx=b[0]-a[0], dz=b[2]-a[2];
  const u=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1)));
  const nx=x-a[0]-u*dx,nz=z-a[2]-u*dz;
  const d=nx*nx+nz*nz;
  if(nearest&&d<nearest.d)Object.assign(nearest,{nx,nz,d});
  return d;
}

function weights(face,x,z){
  const u=x-face.a[0],v=z-face.a[2];
  const s=(u*face.cz-v*face.cx)/face.det, t=(v*face.bx-u*face.bz)/face.det;
  if(s<-.00001||t<-.00001||s+t>1.00001)return;
  return face.a[1]+s*(face.b[1]-face.a[1])+t*(face.c[1]-face.a[1]);
}

// Some leaves are closed in the architectural GLB. Index them fully open
// before baking the geometry, just as for doors already exported open.
export function openWalkDoor(node){
  if(node.userData.walk_open)node.rotateY(node.userData.walk_open);
}

export function standardStep(delta){
  return delta<=.35&&-delta<=.49;
}

// Rules may skip a mesh/face (undefined), keep it as an obstacle (null)
// or assign a floor role (string). No city names or elevation datum required.
export function createWalkSystem({
  hidden=()=>false,
  roleFor=node=>{
    const surface=node.userData.walk_surface;
    return surface===true?'terrain':surface||null;
  },
  faceRole=role=>role,
  allowFloor=()=>true,
  canStep=(_previous,_role,delta)=>standardStep(delta),
}={}){
  function prepareWalkModel(scene,source){
    scene.traverse(n=>{
      openWalkDoor(n);
      if(hidden(n,source))n.visible=false;
      if(n.isMesh)n.userData.source=source;
    });
  }

  function meshIndex(write){
    function add(a,b,c,role,source,joined){
      const high=Math.max(a[1],b[1],c[1]), low=Math.min(a[1],b[1],c[1]);
      const bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],det=bx*cz-bz*cx;
      const floor=faceRole(role,low,high,det);
      if(floor===undefined)return;
      if(floor!==null){
        if(Math.abs(det)<.000001)return;
        // Reject fascia boards, risers and the undersides of elevated decks.
        if(floor!=='terrain' && det>0)return;
        const by=b[1]-a[1],cy=c[1]-a[1];
        // A bevel at a low kerb can be steeper than a ramp. Dropping its
        // triangles leaves an impassable strip on short walking steps.
        const kerb=joined&&det<0&&high-low<=.1001;
        if(!kerb&&Math.hypot(by*cz-bz*cy,bx*cy-by*cx)>Math.abs(det)*1.12)return;
      }
      write(a,b,c,floor,source);
    }

    // A single footprint can cover a group of many small meshes.
    const indexed=new WeakSet();
    function index(mesh,source){
      const {geometry:g}=mesh;
      let node=mesh;
      while(node.parent&&!node.userData.layer)node=node.parent;
      const {walk_ignore,walk_box,joined_ground}=node.userData;
      if(walk_ignore)return;
      const role=roleFor(node,source);
      if(role===undefined)return;
      if(walk_box){
        if(indexed.has(node))return;
        indexed.add(node);
        const [width,height,depth]=walk_box,m=node.matrixWorld.elements;
        const corner=(x,z)=>[m[12]+x*m[0]*width/2+z*m[8]*depth/2,m[13]+height*.55,
                              m[14]+x*m[2]*width/2+z*m[10]*depth/2];
        const a=corner(-1,-1),b=corner(-1,1),c=corner(1,1),d=corner(1,-1);
        add(a,b,c,role);add(a,c,d,role);return;
      }
      const positions=g.attributes.position, m=mesh.matrixWorld.elements;
      const points=[];
      for(let i=0;i<positions.count;i++){
        const x=positions.getX(i), y=positions.getY(i), z=positions.getZ(i);
        points.push([m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],
                     m[2]*x+m[6]*y+m[10]*z+m[14]]);
      }
      const point=i=>points[g.index?g.index.getX(i):i];
      for(let i=0;i<(g.index?.count??positions.count);i+=3)add(point(i),point(i+1),point(i+2),role,source,joined_ground);
    }

    return index;
  }

  function collisionModel(scene,source){
    const builder=collisionBuilder(),index=meshIndex(builder.add);
    scene.traverseVisible(mesh=>{if(mesh.isMesh)index(mesh,source);});
    return builder.finish();
  }

  function walkingSurface(...lifts){
    const grid=collisionGrid(),barriers=[];
    // Seal each directly indexed source before the first query.
    let pending,owner;
    const collect=meshIndex((a,b,c,role,source)=>pending.add(a,b,c,role,source));
    function flush(){
      if(!pending)return;
      grid.attach(pending.finish());
      pending=null;
    }
    function index(mesh,source){
      if(source!==owner)flush();
      owner=source;
      pending??=collisionBuilder();
      collect(mesh,source);
    }
    function attach(model,order){
      flush();
      grid.attach(model,order);
    }
    function tileAt(x,z){
      flush();
      return grid.at(x,z);
    }

    function floor(x,z,previous,level){
      for(const lift of lifts){
        const cabin=lift.support(x,z,previous,level,radius);
        if(cabin!==null)return cabin;
      }
      const tile=tileAt(x,z);
      let best;
      for(const f of tile.floors){
        if(x<f.x0-.00001||x>f.x1+.00001||z<f.z0-.00001||z>f.z1+.00001)continue;
        const y=weights(f,x,z);
        if(y===undefined||!allowFloor(f.role,y,previous,level))continue;
        if(level!==undefined && Math.abs(y-level)>.32)continue;
        if(previous&&!canStep(previous,f.role,y-previous.y))continue;
        if(!best||y>best.y)best={x,y,z,role:f.role,source:f.source};
      }
      return best;
    }

    function hit(f,x,z,contact){
      if(Math.abs(f.det)>1e-8 && weights(f,x,z)!==undefined)return true;
      const d=Math.min(distance2(x,z,f.a,f.b,contact),distance2(x,z,f.b,f.c,contact),
                       distance2(x,z,f.c,f.a,contact));
      return d<radius*radius;
    }

    function free(p,contact){
      if(!p)return false;
      for(const barrier of barriers)if(barrier.blocks(p,radius,contact))return false;
      const {x,y,z}=p;
      return !blocked(tileAt(x,z),x,y,z,contact,hit);
    }

    function walk(p,dx,dz,slide=true){
      // Substeps also keep narrow railings solid at low frame rates.
      const count=Math.ceil(Math.hypot(dx,dz)/.105);
      if(!count)return p;
      dx/=count;dz/=count;
      const contact={};
      for(let i=0;i<count;i++){
        contact.d=radius*radius;
        let next=floor(p.x+dx,p.z+dz,p);
        if(!free(next,contact)){
          if(!slide)break;
          // Follow the actual tangent of the obstacle. Alternating east and
          // south steps made a diagonal handrail feel like a sawtooth.
          const {nx,nz,d}=contact;
          if(d>1e-10&&d<radius*radius){
            const normal=(dx*nx+dz*nz)/d;
            const tx=dx-normal*nx,tz=dz-normal*nz;
            if(tx*tx+tz*tz<(dx*dx+dz*dz)*.004)break;
            const along=floor(p.x+tx,p.z+tz,p);
            if(free(along)){p=along;continue;}
          }
          const x=dx&&floor(p.x+dx,p.z,p), z=dz&&floor(p.x,p.z+dz,p);
          if(free(x)&&(!free(z)||Math.abs(dx)>Math.abs(dz)))next=x;
          else if(free(z))next=z;
          else break;
        }
        p=next;
      }
      return p;
    }
    // A tour can visit the same X/Z twice, first upstairs, then underground.
    const at=([x,z,y])=>floor(x,z,undefined,y);
    return {index,attach,floor,at,free,walk,addBarrier:barrier=>barriers.push(barrier),
      get faceCount(){flush();return grid.faces;},get bufferBytes(){flush();return grid.bytes;}};
  }

  return {prepareWalkModel,collisionModel,walkingSurface};
}
