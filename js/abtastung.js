// WebGL does not expose the sample coordinates of the default framebuffer.
// Measure them once, before the first full clear. A white 1/16-pixel square
// scans a pixel in 16 × 16 steps. Repeat at all 4 × 4 pixel phases. Use the
// original mesh if the pattern varies or the resolved sample count differs.
import {BufferGeometry,Color,Float32BufferAttribute,Mesh,OrthographicCamera,RawShaderMaterial,Scene} from 'three';

export function samplePattern(renderer,width,height){
  const gl=renderer.getContext();
  const samples=Math.max(1,gl.getParameter(gl.SAMPLES)),bits=gl.getParameter(gl.SUBPIXEL_BITS);
  const bins=16,repeat=4,size=bins*repeat;
  if(samples>8||bits<4||width<size||height<size||gl.isContextLost())return;
  const vertices=[];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x+Math.floor(x/repeat)/bins,v=y+Math.floor(y/repeat)/bins;
    const a=2*u/width-1,b=2*v/height-1,c=a+2/width/bins,d=b+2/height/bins;
    vertices.push(a,b,0,c,b,0,c,d,0,a,b,0,c,d,0,a,d,0);
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(vertices,3));
  const mat=new RawShaderMaterial({
    vertexShader:'attribute vec3 position; void main(){gl_Position=vec4(position,1.0);}',
    fragmentShader:'precision highp float; void main(){gl_FragColor=vec4(1.0);}',
    depthWrite:false,depthTest:false
  });
  const scene=new Scene(),mesh=new Mesh(geo,mat);
  scene.background=new Color(0);mesh.frustumCulled=false;scene.add(mesh);
  const data=new Uint8Array(4*size*size);
  const shadows=renderer.shadowMap.enabled;
  try{
    renderer.shadowMap.enabled=false;
    renderer.render(scene,new OrthographicCamera(-1,1,1,-1,.1,10));
    gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,data);
  }finally{
    renderer.shadowMap.enabled=shadows;
    geo.dispose();mat.dispose();
  }
  const points=[];
  for(let y=0;y<bins;y++)for(let x=0;x<bins;x++){
    const start=4*repeat*(y*size+x);
    const value=data[start];
    for(let i=0;i<repeat;i++)for(let j=0;j<repeat;j++){
      if(data[start+4*(i*size+j)]!==value)return;
    }
    if(!value)continue;
    if(Math.abs(value*samples-255)>samples)return;
    points.push((x+.5)/bins,(y+.5)/bins);
  }
  if(points.length===2*samples)return {points,pad:.5/bins+2**-bits+.003};
}
