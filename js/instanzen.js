// Three r180 sorts opaque draws by material and depth. Only join consecutive
// entries *after* visibility, camera layers and sorting have been resolved.
// The original nodes still drive picking, animation, shadows and exports.
import {Material, Matrix3, Matrix4, Object3D, REVISION} from 'three';

const capacity=12;
function suitable(item,eye){
  const {object:o,geometry:g,material:m,group}=item;
  return group==null && o.isMesh && !o.isInstancedMesh && !o.isBatchedMesh && !o.isSkinnedMesh &&
    o.geometry===g && o.material===m && o.layers.test(eye.layers) &&
    o.onBeforeRender===Object3D.prototype.onBeforeRender && o.onAfterRender===Object3D.prototype.onAfterRender &&
    m.type==='MeshStandardMaterial' && !m.transparent && !m.transmission && !m.wireframe &&
    !m.displacementMap && !m.alphaHash && !m.stencilWrite && !m.clippingPlanes &&
    m.onBeforeCompile===Material.prototype.onBeforeCompile && m.onBeforeRender===Material.prototype.onBeforeRender &&
    !g.isInstancedBufferGeometry && !g.morphAttributes.position && !g.morphAttributes.normal &&
    g.index && g.attributes.position && g.drawRange.start===0 && g.drawRange.count>=g.index.count &&
    o.matrixWorld.determinant()>0;
}

// A normal InstancedMesh multiplies two Float32 matrices on the GPU. Upload
// the same CPU-computed matrices as the individual draws to keep subpixel
// edges and normals identical, even far from the origin.
function slot(material){
  const copy=material.clone();
  const objects=new Float32Array(16*capacity),views=new Float32Array(16*capacity),normals=new Float32Array(9*capacity);
  copy.onBeforeCompile=shader=>{
    shader.uniforms.sfWorld={value:objects};
    shader.uniforms.sfView={value:views};
    shader.uniforms.sfNormal={value:normals};
    shader.vertexShader=`
      uniform mat4 sfWorld[${capacity}];
      uniform mat4 sfView[${capacity}];
      uniform mat3 sfNormal[${capacity}];
      #define modelMatrix sfWorld[gl_InstanceID]
      #define modelViewMatrix sfView[gl_InstanceID]
      #define normalMatrix sfNormal[gl_InstanceID]
    `+shader.vertexShader;
  };
  copy.customProgramCacheKey=()=>'stadtform-instanz-'+capacity;
  material.addEventListener('dispose',()=>copy.dispose());
  return {copy,objects,views,normals,version:material.version};
}

export function instanceDraws(renderer,whole){
  if(REVISION!=='180' || !renderer.renderLists || !(renderer.capabilities?.maxVertexUniforms>=256))return;
  const slots=new WeakMap(),buffers=new WeakMap(),view=new Matrix4(),normal=new Matrix3();
  // Alternate materials so Three uploads fresh uniforms for consecutive draws.
  let previous;
  return function pass(scene,camera,direct){
    if(scene.overrideMaterial || camera.isArrayCamera || renderer.xr?.isPresenting)return;
    const list=renderer.renderLists.get(scene,0).opaque;
    let cursor=0,skip=0;
    const refreshed=new Set();
    return function submit(obj,geo,mat,group){
      const start=cursor,first=list[cursor++];
      if(!first || first.object!==obj || first.material!==mat || first.geometry!==geo || group!=null)return false;
      if(start<skip)return -1;
      if(list[start+1]?.geometry!==geo || list[start+1].material!==mat || !suitable(first,camera) || !whole(first,camera))return false;
      let end=start+1;
      while(end<list.length && end-start<capacity){
        const item=list[end];
        if(item.geometry!==geo || item.material!==mat || item.object.receiveShadow!==obj.receiveShadow ||
           !suitable(item,camera) || !whole(item,camera))break;
        end++;
      }
      if(end-start<3)return false;
      if(!slots.has(mat))slots.set(mat,[slot(mat)]);
      const pair=slots.get(mat);
      const data=pair[0]===previous?(pair[1]??=slot(mat)):pair[0];
      if(data.version!==mat.version){data.copy.needsUpdate=true;data.version=mat.version;}
      if(!refreshed.has(data)){data.copy.copy(mat);refreshed.add(data);}
      previous=data;
      for(let i=start;i<end;i++){
        const world=list[i].object.matrixWorld, j=i-start;
        world.toArray(data.objects,16*j);
        view.multiplyMatrices(camera.matrixWorldInverse,world).toArray(data.views,16*j);
        normal.getNormalMatrix(view).toArray(data.normals,9*j);
      }
      // The submitted geometry uses exactly the original VAO, attributes and
      // index. No extra buffers or persistent changes to the shared GLB.
      if(!buffers.has(geo))buffers.set(geo,Object.create(geo,{isInstancedBufferGeometry:{value:true}}));
      const buffer=buffers.get(geo);
      buffer.instanceCount=end-start;
      direct.call(renderer,camera,scene,buffer,data.copy,obj,null);
      skip=end;
      return end-start;
    };
  };
}
