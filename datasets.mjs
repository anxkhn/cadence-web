import {cachedShards,corpusDirectory,importShard} from './cache.mjs';
import {publishActiveCorpus,persistedActiveIndex,completedInstalls,writeCompletedInstalls,installKey} from './active-corpus.mjs';
import {latestManifest,selectPacks,downloadPack,objectMetadata} from './google-storage.mjs';
import {saveModel,savedModel} from './model-cache.mjs';

const LOCK='vector-music-active-corpus';
const locked=work=>navigator.locks?.request?navigator.locks.request(LOCK,{mode:'exclusive'},work):work();
const releaseOf=record=>/^updatable_db_v3\/(\d{8}-\d{6})\//.exec(record.provenance?.object||'')?.[1]??null;
const ignoreMissing=error=>{if(error.name!=='NotFoundError')throw error;};

export function manifestCountries(manifest){
  if(!Array.isArray(manifest?.packs))throw new Error('Invalid manifest');
  const counts=new Map();
  for(const pack of manifest.packs){const match=/^([A-Z]{2})[a-f0-9]{32}$/.exec(pack?.name||'');if(match)counts.set(match[1],(counts.get(match[1])||0)+1);}
  return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([country,shards])=>({country,shards}));
}

// Groups verified OPFS records by region and release. Only a recorded, fully present install is switchable.
// activeIndex must be the persisted OPFS pointer, never a session-only selection.
export function summarizeDatasets(valid,activeIndex,installs=[]){
  const present=new Set(),active=new Set((activeIndex?.entries||[]).map(entry=>entry.filename)),groups=new Map();
  for(const {record,storage}of valid)if(storage==='opfs')present.add(record.filename);
  const complete=new Map();
  const legacy=activeIndex&&installKey(activeIndex)?[{key:installKey(activeIndex),entries:activeIndex.entries}]:[];
  for(const install of [...legacy,...installs])if(install.entries.every(entry=>present.has(entry.filename))&&!complete.has(install.key))complete.set(install.key,install);
  for(const {record,storage}of valid){
    if(storage!=='opfs')continue;
    const region=record.name==='core'?'core':record.name.slice(0,2),release=record.name==='core'?null:releaseOf(record),key=`${region}/${release??'import'}`;
    const group=groups.get(key)||{key,region,release,files:0,bytes:0,activeFiles:0,records:[]};
    if(group.records.some(item=>item.filename===record.filename))continue;
    group.files++;group.bytes+=record.size;group.records.push(record);if(active.has(record.filename))group.activeFiles++;
    groups.set(key,group);
  }
  return [...groups.values()].map(group=>({...group,active:group.activeFiles>0,complete:group.region==='core'||complete.has(group.key),install:complete.get(group.key)??null}))
    .sort((a,b)=>a.region==='core'?1:b.region==='core'?-1:a.key.localeCompare(b.key));
}

export async function listDatasets(){
  const directory=await corpusDirectory(),[inventory,persisted,installs]=await Promise.all([cachedShards(),persistedActiveIndex(directory),completedInstalls(directory)]);
  return {datasets:summarizeDatasets(inventory.valid,persisted.index,installs),active:persisted,errors:inventory.errors};
}

export async function deleteDataset(key,{allowActive=false}={}){
  if(typeof key!=='string'||!/^(?:core|[A-Z]{2})\/(?:\d{8}-\d{6}|import)$/.test(key))throw new Error('Choose a dataset to delete');
  return locked(async()=>{
    const directory=await corpusDirectory();if(!directory)throw new Error('No OPFS datasets to delete');
    // Recheck the persisted pointer under the same lock that publication uses.
    const persisted=await persistedActiveIndex(directory),{datasets}=await listDatasets(),group=datasets.find(item=>item.key===key);
    if(!group)throw new Error('This dataset is no longer installed');
    if(persisted.damaged&&!allowActive)throw new Error('The saved active library is unreadable. Repair it before deleting datasets');
    const active=new Set((persisted.index?.entries||[]).map(entry=>entry.filename));
    if(persisted.damaged||group.records.some(record=>active.has(record.filename))){
      if(!allowActive)throw new Error('Switch to another dataset before deleting the active one');
      await directory.removeEntry('active-corpus.json').catch(ignoreMissing);
    }
    const removed=new Set(group.records.map(record=>record.filename));
    const installs=await completedInstalls(directory),kept=installs.filter(item=>item.key!==key&&!item.entries.some(entry=>removed.has(entry.filename)));
    if(kept.length!==installs.length)await writeCompletedInstalls(directory,kept);
    // Remove the index before the data so an interruption leaves an ignored orphan, never a dangling record.
    for(const record of group.records){
      await directory.removeEntry(`${record.name}-${record.sha256}.json`).catch(ignoreMissing);
      await directory.removeEntry(record.filename).catch(ignoreMissing);
    }
    return {deleted:key,files:group.files,bytes:group.bytes};
  });
}

// Deletes any library. If it is active, another complete install is published first so the pointer never dangles;
// with no fallback the pointer is removed under the lock and setup runs again.
export async function deleteLibrary(key,{signal}={}){
  const {datasets}=await listDatasets(),group=datasets.find(item=>item.key===key);
  if(!group)throw new Error('This library is no longer installed');
  let switched=null;
  if(group.active){
    const files=new Set(group.records.map(record=>record.filename));
    const fallback=datasets.find(item=>item.key!==key&&item.region!=='core'&&item.install&&!item.install.entries.some(entry=>files.has(entry.filename)));
    if(fallback){await activateDataset(fallback.key,{signal});switched=fallback.key;}
  }
  signal?.throwIfAborted();
  return {...await deleteDataset(key,{allowActive:true}),switched};
}

export async function activateDataset(key,{signal}={}){
  const {datasets}=await listDatasets(),group=datasets.find(item=>item.key===key);
  if(!group||group.region==='core'||!group.install)throw new Error('Choose a completely installed regional dataset');
  const {install}=group,regional=install.entries.filter(entry=>entry.name!=='core').length;
  return publishActiveCorpus(install.entries,{mode:'download',country:install.country??group.region,release:install.release??group.release,regionalLimit:install.regionalLimit??(regional===1?1:27),includeCore:install.entries.some(entry=>entry.name==='core'),selectedNames:install.entries.map(entry=>entry.name)},{signal});
}

// Resolves verified cached shards first, so quota is checked against bytes that still need writing.
export async function planInstall(packs,existing,persistent,signal){
  const target=persistent?'opfs':'memory',plan=[];let writeBytes=0,downloadBytes=0,largest=0;
  for(const pack of packs){
    signal?.throwIfAborted();
    const candidates=existing.filter(item=>item.record.name===pack.name&&item.file.size===pack.size&&item.record.provenance).sort((a,b)=>(b.storage===target)-(a.storage===target));
    let reuse=null;
    if(candidates.length){
      const metadata=await objectMetadata(pack.object,signal),cached=candidates.find(item=>item.record.provenance.generation===metadata.generation&&item.record.provenance.crc32c===metadata.crc32c);
      if(cached)reuse={item:cached,metadata};
    }
    if(!reuse){downloadBytes+=pack.size;writeBytes+=pack.size;largest=Math.max(largest,pack.size);}
    else if(reuse.item.storage!==target){writeBytes+=pack.size;largest=Math.max(largest,pack.size);}
    plan.push({pack,reuse});
  }
  return {plan,writeBytes,downloadBytes,largest};
}
export async function checkQuota(writeBytes,largest=0){
  if(!writeBytes||!navigator.storage?.estimate)return;
  const estimate=await navigator.storage.estimate();
  if(Number.isFinite(estimate.quota)&&estimate.quota-(estimate.usage||0)<writeBytes+largest)throw new Error('Not enough storage space on this device');
}

export function regionPacks(manifest,country,includeCore=true,limit=27){
  const all=selectPacks(manifest,country,includeCore);
  return all.filter(pack=>pack.name==='core').concat(all.filter(pack=>pack.name!=='core').slice(0,limit));
}
// Total download size of a region's library, read from the latest manifest without downloading packs.
export async function regionSize({country='US',includeCore=true,limit=27,signal}={}){
  const {manifest}=await latestManifest(signal);
  return regionPacks(manifest,country.toUpperCase(),includeCore,limit).reduce((n,pack)=>n+pack.size,0);
}

export async function installRegion({country='US',includeCore=true,limit=27,persistent=true,signal,onProgress=()=>{}}={}){
  country=country.toUpperCase();
  if(!/^[A-Z]{2}$/.test(country))throw new Error('Enter a two-letter country code');
  onProgress({phase:'manifest',loaded:0,total:0});
  const {release,manifest}=await latestManifest(signal);
  const packs=regionPacks(manifest,country,includeCore,limit),total=packs.reduce((n,pack)=>n+pack.size,0);
  const {plan,writeBytes,largest}=await planInstall(packs,(await cachedShards()).valid,persistent,signal);
  if(persistent)await checkQuota(writeBytes,largest);
  const records=[];let done=0;
  for(const [i,{pack,reuse}]of plan.entries()){
    signal?.throwIfAborted();
    if(reuse){
      const {item,metadata}=reuse;
      records.push(item.storage===(persistent?'opfs':'memory')?{...item.record,provenance:{...item.record.provenance,object:pack.object}}:await importShard(new File([item.file],`v3_${pack.name}.leveldb`),persistent,{...pack,sha256:item.record.sha256,source:item.record.provenance.source,generation:metadata.generation,crc32c:metadata.crc32c,md5Hash:metadata.md5Hash}));
      done+=pack.size;onProgress({phase:'download',file:i+1,files:plan.length,loaded:done,total});continue;
    }
    const {file,metadata,source}=await downloadPack(pack,{signal,onProgress:loaded=>onProgress({phase:'download',file:i+1,files:plan.length,loaded:done+loaded,total})});
    signal?.throwIfAborted();
    records.push(await importShard(file,persistent,{...pack,source,generation:metadata.generation,crc32c:metadata.crc32c,md5Hash:metadata.md5Hash}));done+=pack.size;
  }
  onProgress({phase:'activate',loaded:total,total});
  return publishActiveCorpus(records,{mode:'download',country,release,regionalLimit:limit,includeCore,selectedNames:packs.map(pack=>pack.name)},{persistent,signal});
}

async function readBounded(response,limit,onProgress){
  const total=Number(response.headers.get('content-length'))||limit,reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw new Error('Model file is larger than expected');chunks.push(value);onProgress(size,total);}}
  finally{await reader.cancel().catch(()=>{});}
  return new Blob(chunks);
}

// Looks for the pinned model files next to the app. Returns null when they are not deployed.
export async function fetchSameOriginModel({base=globalThis.location?.href,signal,onProgress=()=>{}}={}){
  const files=[['model/libsense_nnfp_v3.so',5074880],['model/v3_config_tah',500745]],blobs=[];
  for(const [path,size]of files){
    let response;
    try{response=await fetch(new URL(`./${path}`,base),{credentials:'same-origin',cache:'no-store',signal});}
    catch(error){if(error?.name==='AbortError')throw error;return null;}
    if(!response.ok||!response.body||/^text\/html\b/i.test(response.headers.get('content-type')||'')){response.body?.cancel().catch(()=>{});return null;}
    blobs.push(await readBounded(response,size,(loaded)=>onProgress({file:path,loaded:blobs.reduce((n,b)=>n+b.size,0)+loaded,total:5074880+500745})));
  }
  return {library:new File([blobs[0]],'libsense_nnfp_v3.so'),config:new File([blobs[1]],'v3_config_tah')};
}

export async function ensureModel({signal,onProgress,persistent=!!navigator.storage?.getDirectory}={}){
  const cached=await savedModel();if(cached)return {source:'cache',...cached};
  const remote=await fetchSameOriginModel({signal,onProgress});if(!remote)return null;
  // A server that answers with something other than the pinned files is treated as not deploying them.
  try{await saveModel(remote.library,remote.config,persistent);}catch{return null;}
  return {source:'same-origin',...remote};
}
