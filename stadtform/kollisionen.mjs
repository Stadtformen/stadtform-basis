// Optional Node compiler. The caller supplies scene decoding and walking rules.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {collisionVersion} from '../js/kollision.js';
import {coverageCells,districtSpan} from '../js/viertellader.js';

const sha=data=>createHash('sha256').update(data).digest('hex');
const defaultCoverage=model=>({cells:coverageCells(model)});

export async function compileCollisions({target,models,offset,loadScene,collisionModel,coverage=defaultCoverage}){
  const files=Object.create(null);
  for(const {id,source=id} of models){
    if(!id||/[\/\\]/.test(id)||Object.hasOwn(files,id))throw Error('Invalid or duplicate model '+id);
    const bytes=await readFile(join(target,id+'.glb'));
    const scene=await loadScene(bytes,source,offset);
    const model=collisionModel(scene,source);
    const packed=gzipSync(new Uint8Array(model.buffer),{level:3});
    await writeFile(join(target,id+'.walk'),packed);
    files[id]={glb:sha(bytes),walk:sha(packed),...coverage(model,scene)};
  }
  return {version:collisionVersion,grid:districtSpan,offset,files};
}
