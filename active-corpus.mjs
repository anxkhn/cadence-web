import {corpusDirectory,validateRecord,verifiedFile,cachedShards} from './cache.mjs';
import {sha256} from './config.mjs';
import {objectUrl} from './google-storage.mjs';
const ACTIVE='active-corpus.json';
let sessionActive=null,publication=Promise.resolve();
function orderedIdentity(index){
  return {version:1,mode:index.mode,country:index.country,release:index.release,regionalLimit:index.regionalLimit,includeCore:index.includeCore,entries:index.entries.map(entry=>({name:entry.name,sha256:entry.sha256,size:entry.size,filename:entry.filename,generation:entry.provenance?.generation??null,object:entry.provenance?.object??null}))};
}
async function indexDigest(index){return sha256(new Blob([JSON.stringify(orderedIdentity(index))]));}
async function validateIndex(index){
  if(index?.version!==1||!['download','import'].includes(index.mode)||!Array.isArray(index.entries)||!index.entries.length||index.entries.length>56||typeof index.includeCore!=='boolean')throw new Error('Invalid active corpus index');
  const names=new Set();for(const record of index.entries){validateRecord(record);if(names.has(record.name))throw new Error('Duplicate active shard name');names.add(record.name);}
  if(index.includeCore!==names.has('core'))throw new Error('Active core selection differs from its entries');
  if(index.mode==='download'){
    const count=index.entries.filter(entry=>entry.name!=='core').length;
    if(!/^[A-Z]{2}$/.test(index.country)||!/^\d{8}-\d{6}$/.test(index.release)||![1,27].includes(index.regionalLimit)||count<1||count>index.regionalLimit||index.entries.length>28||!index.entries.some(entry=>entry.name.startsWith(index.country)))throw new Error('Invalid downloaded corpus scope');
    for(const entry of index.entries){
      const object=entry.name==='core'?'static/tree_core_shard':`updatable_db_v3/${index.release}/${entry.name}`;
      if(entry.name!=='core'&&!entry.name.startsWith(index.country)||entry.provenance?.object!==object||!/^\d{1,30}$/.test(entry.provenance?.generation))throw new Error('Active shard provenance differs from its scope');
      objectUrl(object,true,entry.provenance.generation);
    }
  }else if(index.country!==null||index.release!==null||index.regionalLimit!==null)throw new Error('Imported mixed corpus must not claim a release or country');
  if(index.identity!==await indexDigest(index))throw new Error('Active corpus identity changed');
  return index;
}
async function openIndex(index,directory){
  await validateIndex(index);const corpus=[],errors=[];
  for(const record of index.entries){
    try{corpus.push({name:record.name,file:await verifiedFile(record,directory),summary:record.summary});}
    catch(error){errors.push({name:record.name,indexName:directory?ACTIVE:null,error:error.message});}
  }
  return {index,corpus:errors.length?[]:corpus,errors,complete:errors.length===0,storage:directory?'opfs':'memory'};
}
const INSTALLS='completed-installs.dat';
// Reads only the OPFS pointer, ignoring any session-only selection. damaged means it exists but cannot be trusted.
export async function persistedActiveIndex(directory){
  directory??=await corpusDirectory();if(!directory)return {index:null,damaged:false};
  let file;try{file=await(await directory.getFileHandle(ACTIVE)).getFile();}catch(error){if(error.name==='NotFoundError')return {index:null,damaged:false};throw error;}
  try{if(file.size>128*1024)throw new Error('Oversized active corpus index');return {index:await validateIndex(JSON.parse(await file.text())),damaged:false};}
  catch{return {index:null,damaged:true};}
}
export async function completedInstalls(directory){
  directory??=await corpusDirectory();if(!directory)return [];
  try{const file=await(await directory.getFileHandle(INSTALLS)).getFile();if(file.size>512*1024)return [];const list=JSON.parse(await file.text());return Array.isArray(list)?list.filter(item=>typeof item?.key==='string'&&Array.isArray(item.entries)):[];}
  catch{return [];}
}
export async function writeCompletedInstalls(directory,list){
  const writer=await(await directory.getFileHandle(INSTALLS,{create:true})).createWritable();
  try{await writer.write(JSON.stringify(list));await writer.close();}catch(error){await writer.abort().catch(()=>{});throw error;}
}
export function installKey(index){return index.mode==='download'?`${index.country}/${index.release}`:null;}
async function recordInstall(directory,index){
  const key=installKey(index);if(!key)return;
  const list=(await completedInstalls(directory)).filter(item=>item.key!==key);
  list.push({key,country:index.country,release:index.release,regionalLimit:index.regionalLimit,includeCore:index.includeCore,entries:index.entries.map(({name,sha256,size,filename,provenance})=>({name,sha256,size,filename,provenance}))});
  await writeCompletedInstalls(directory,list);
}
export async function activeCorpus(){
  try{
    if(sessionActive)return await openIndex(sessionActive,null);
    const directory=await corpusDirectory();if(!directory)return {index:null,corpus:[],errors:[],complete:false};
    let file;try{file=await(await directory.getFileHandle(ACTIVE)).getFile();}catch(error){if(error.name==='NotFoundError')return {index:null,corpus:[],errors:[],complete:false};throw error;}
    if(file.size>128*1024)throw new Error('Oversized active corpus index');
    return await openIndex(JSON.parse(await file.text()),directory);
  }catch(error){return {index:null,corpus:[],errors:[{indexName:sessionActive?null:ACTIVE,error:error.message}],complete:false,storage:sessionActive?'memory':'opfs'};}
}
export async function publishActiveCorpus(records,scope,{persistent=true,signal,onCommit=()=>{}}={}){
  const work=async()=>{
    signal?.throwIfAborted();
    const entries=records.map(({name,sha256,size,filename,provenance})=>JSON.parse(JSON.stringify({name,sha256,size,filename,provenance}))),index={version:1,mode:scope.mode,country:scope.mode==='download'?scope.country:null,release:scope.mode==='download'?scope.release:null,regionalLimit:scope.mode==='download'?(scope.regionalLimit??(entries.filter(entry=>entry.name!=='core').length===1?1:27)):null,includeCore:entries.some(entry=>entry.name==='core'),entries};
    if(scope.selectedNames&&(scope.selectedNames.length!==entries.length||scope.selectedNames.some((name,i)=>name!==entries[i].name)))throw new Error('The staged corpus differs from the full ordered selection');
    if(typeof scope.includeCore==='boolean'&&scope.includeCore!==index.includeCore)throw new Error('The staged core differs from the requested selection');
    index.identity=await indexDigest(index);
    const encoded=JSON.stringify(index);if(new Blob([encoded]).size>128*1024)throw new Error('Active corpus index exceeds budget');
    const directory=persistent?await corpusDirectory(true):null,state=await openIndex(index,directory);
    if(!state.complete)throw new Error(`Active corpus not published: ${state.errors.map(item=>item.error).join('; ')}`);
    signal?.throwIfAborted();
    if(persistent){
      const writer=await(await directory.getFileHandle(ACTIVE,{create:true})).createWritable({mode:'exclusive'});
      try{await writer.write(encoded);signal?.throwIfAborted();onCommit();await writer.close();}
      catch(error){await writer.abort().catch(()=>{});throw error;}
      sessionActive=null;
      await recordInstall(directory,index).catch(()=>{});
    }else {onCommit();sessionActive=index;}
    return index;
  };
  const queued=()=>navigator.locks?.request?navigator.locks.request('vector-music-active-corpus',{mode:'exclusive',signal},work):work();
  const result=publication.then(queued,queued);publication=result.catch(()=>{});return result;
}
export function matchesCorpusControls(index,{mode,country,regionalCount,includeCore,entries}){
  if(!index||index.mode!==mode)return false;
  if(mode==='import')return !entries||entries.length===index.entries.length&&entries.every((entry,i)=>entry.name===index.entries[i].name&&entry.sha256===index.entries[i].sha256);
  return index.country===country.toUpperCase()&&index.includeCore===includeCore&&index.regionalLimit===regionalCount;
}
export async function removeCacheIndex(indexName){
  if(typeof indexName!=='string'||indexName.length>255||indexName.includes('/')||indexName.includes('\\')||!indexName.endsWith('.json'))throw new Error('Choose a cache index to remove');
  const work=async()=>{
    const directory=await corpusDirectory();if(!directory)throw new Error('No OPFS cache to remove');
    const failures=indexName===ACTIVE?(await activeCorpus()).errors:(await cachedShards()).errors;
    if(!failures.some(item=>item.indexName===indexName))throw new Error('This index is no longer damaged. Check local setup again.');
    await directory.removeEntry(indexName);
  };
  if(navigator.locks?.request)await navigator.locks.request('vector-music-active-corpus',{mode:'exclusive'},work);else await work();
}
