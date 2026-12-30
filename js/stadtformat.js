// Read the portable index without a renderer, viewer state or city-specific rules.
export function openCity(index){
  if(index?.format!=='stadtform'||index.schema_version!==1)throw Error('Unbekanntes Stadtformat');
  const {models,coordinates,material_library:library}=index;
  if(!models||coordinates?.units!=='m'||coordinates.axes?.join()!=='east,up,south'||
     coordinates.origin_ENH_m?.length!==3||!coordinates.origin_ENH_m.every(Number.isFinite))
    throw Error('Unvollständiger Stadtkatalog');
  const world=[];
  for(const [id,m] of Object.entries(models)){
    if(!/^[^/\\?#]+\.glb$/.test(m.file)||m.bounds_m?.length!==2||
       !m.bounds_m.every(p=>p.length===3&&p.every(Number.isFinite))||
       m.bounds_m[0].some((x,i)=>x>m.bounds_m[1][i]))throw Error('Ungültiges Modell '+id);
    if(m.space==='world'&&!m.variant_of)world.push(id);
    for(const child of Object.values(m.variants??{})){
      if(!Object.hasOwn(models,child)||models[child].variant_of!==id||models[child].space!==m.space)
        throw Error('Ungültige Variante von '+id);
    }
  }

  // Alternatives replace the parent. Never silently load both into a scene.
  function model(id,variant){
    if(!Object.hasOwn(models,id))throw Error('Unbekanntes Modell '+id);
    const base=models[id];
    if(variant===undefined)return base;
    if(!Object.hasOwn(base.variants??{},variant))throw Error('Unbekannte Variante von '+id);
    return models[base.variants[variant]];
  }

  // GLB JSON or GLTFLoader material. Return a copy, never modify the original.
  function surface(material,state){
    const tag=material?.extras?.stadtform??material?.userData?.stadtform;
    if(library?.version!==1||tag?.version!==library.version||
       !Object.hasOwn(library.surfaces??{},tag.surface))return;
    const preset=library.surfaces[tag.surface];
    const value=Object.hasOwn(preset.states??{},state)?preset.states[state]:preset;
    return {id:tag.surface,metallicFactor:value.metallicFactor,roughnessFactor:value.roughnessFactor};
  }
  return {id:index.id,coordinates,world,model,surface,walking:index.walking};
}
