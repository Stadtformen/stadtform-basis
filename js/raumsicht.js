// Select only whole drawing groups from an application's existing candidates.
// The caller supplies conservative model bounds in the same frame as the
// cameras, or undefined for objects that must never be deferred.
import {Box3,Camera,Frustum,Matrix4,Quaternion,Vector3} from 'three';

function box(bounds,offset){
  if(!Array.isArray(bounds)||bounds.length!==2||
     !bounds.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return;
  const [min,max]=bounds.map(p=>new Vector3().fromArray(p).add(offset));
  const result=new Box3(min,max);
  if(!result.isEmpty())return result.expandByScalar(.25);
}

// Leave angular room for a turn. Enlarge only the lateral planes of
// the main camera, never narrow the projection or change the real camera.
function volume(){
  const matrix=new Matrix4(),frustum=new Frustum();
  return (camera,margin)=>{
    if(!camera?.isCamera)return;
    camera.updateWorldMatrix(true,false);
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if(!matrix.elements.every(Number.isFinite)||!matrix.determinant())return;
    if(margin>0){
      const scale=1/(1+margin);
      for(let i=0;i<16;i+=4){
        matrix.elements[i]*=scale;
        matrix.elements[i+1]*=scale;
      }
    }
    frustum.setFromProjectionMatrix(matrix);
    if(frustum.planes.every(p=>Number.isFinite(p.constant)&&Number.isFinite(p.normal.lengthSq())))return frustum;
  };
}

export function spatialView(names,{boundsOf,groupOf=name=>name,offset=[0,0,0]}){
  if(!Array.isArray(offset)||offset.length!==3||!offset.every(Number.isFinite))throw Error('Ungültiger Sichtursprung');
  const shift=new Vector3().fromArray(offset),records=new Map();
  for(const name of names)records.set(name,{box:box(boundsOf(name),shift),group:groupOf(name)});
  const volumes=[],eye=new Vector3();
  // Include all passes which can see the scene, e.g. the shadow camera.
  // An unknown source or invalid camera restores the original request.
  return function select(wanted,loaded,cameras,{near=0,margin=0,keep}={}){
    if(!(wanted instanceof Set))wanted=new Set(wanted);
    if(!cameras?.length||!Number.isFinite(near)||near<0||!Number.isFinite(margin)||margin<0)return wanted;
    const views=cameras.map((camera,i)=>(volumes[i]??=volume())(camera,i===0?margin:0));
    if(views.some(view=>!view))return wanted;
    eye.setFromMatrixPosition(cameras[0].matrixWorld);
    const groups=new Set();
    for(const name of wanted){
      const record=records.get(name);
      if(!record)return wanted;
      const {box,group}=record;
      if(groups.has(group))continue;
      if(!box||loaded.has(name)||keep?.has(name)||box.distanceToPoint(eye)<=near||
         views.some(view=>view.intersectsBox(box)))groups.add(group);
    }
    const selected=new Set();
    for(const name of wanted)if(groups.has(records.get(name).group))selected.add(name);
    return selected;
  };
}

// Extrapolate the last two actual poses, including strafing and backwards
// motion. The returned camera is reused and must only be used for planning.
export function viewForecast({seconds=.55,maxDistance=3,maxAngle=Math.PI/6}={}){
  if(![seconds,maxDistance,maxAngle].every(v=>Number.isFinite(v)&&v>0))
    throw RangeError('Ungültiger Vorlauf');
  const future=new Camera(),previous=new Vector3(),rotation=new Quaternion();
  const travel=new Vector3(),turn=new Quaternion(),axis=new Vector3();
  let seeded=false;
  function predict(camera,dt){
    camera.getWorldPosition(future.position);
    camera.getWorldQuaternion(future.quaternion);
    travel.subVectors(future.position,previous);
    // Ignore the settling eye height of an otherwise stationary walker.
    travel.y=0;
    turn.copy(rotation).invert().multiply(future.quaternion).normalize();
    previous.copy(future.position);
    rotation.copy(future.quaternion);
    if(!seeded){seeded=true;return;}
    const distance=travel.length(),angle=2*Math.acos(Math.min(1,Math.abs(turn.w)));
    // A long pause, jump or snap to a different viewpoint is not a velocity.
    if(!(dt>0&&dt<=.25)||distance>maxDistance||angle>Math.PI/2||
       (distance<.0001&&angle<.0001))return;
    future.position.add(travel.multiplyScalar(seconds/dt).clampLength(0,maxDistance));
    if(angle>=.0001){
      axis.set(turn.x,turn.y,turn.z).normalize();
      if(turn.w<0)axis.negate();
      future.quaternion.multiply(turn.setFromAxisAngle(axis,Math.min(maxAngle,angle*seconds/dt)));
    }
    future.projectionMatrix.copy(camera.projectionMatrix);
    future.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    future.updateMatrixWorld(true);
    return future;
  }
  return {predict,reset(){seeded=false;}};
}
