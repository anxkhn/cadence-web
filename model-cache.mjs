import {sha256,parseConfig} from './config.mjs';
const SO_SHA='cf1d6b369dca5e7ae055a6d8e2173986a7f0cc930b9b8d2fe323526f26278f7f';
let temporary=null;
export async function saveModel(library,config,persistent){
  if(library.size!==5074880||await sha256(library)!==SO_SHA)throw new Error('Pinned ARM64 NNFP v3 library required');
  await parseConfig(config);
  if(!persistent){temporary={library,config};return {persistent:false,libraryBytes:library.size,configBytes:config.size};}
  const root=await navigator.storage.getDirectory(),directory=await root.getDirectoryHandle('vector-music-model-v3',{create:true});
  for(const [name,file]of [['nnfp-v3.so',library],['v3_config_tah',config]]){const handle=await directory.getFileHandle(name,{create:true}),writer=await handle.createWritable();await file.stream().pipeTo(writer);}
  return {persistent:true,libraryBytes:library.size,configBytes:config.size,librarySha256:SO_SHA};
}
export async function savedModel(){
  if(temporary)return temporary;
  if(!navigator.storage?.getDirectory)return null;
  try{
    const root=await navigator.storage.getDirectory(),directory=await root.getDirectoryHandle('vector-music-model-v3');
    const library=await(await directory.getFileHandle('nnfp-v3.so')).getFile(),config=await(await directory.getFileHandle('v3_config_tah')).getFile();
    if(library.size!==5074880||await sha256(library)!==SO_SHA)throw new Error('Cached model library changed');
    await parseConfig(config);return {library,config};
  }catch(error){if(error.name==='NotFoundError')return null;throw error;}
}
