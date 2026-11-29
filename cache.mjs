import {SSTable} from './sstable.mjs';
import {sha256} from './config.mjs';
import {objectName,objectUrl,boundedJson} from './google-storage.mjs';

const MAX_SHARD = 64*1024*1024;
const NAME = /^(?:v3_)?(?:core|[A-Z]{2}[a-f0-9]{32})(?:\.leveldb)?$/;
export const memoryCorpus = new Map();
export const memoryRecords = new Map();
export async function corpusDirectory(create=false){
  if(!navigator.storage?.getDirectory){if(create)throw new Error('OPFS unavailable; select session-only storage');return null;}
  try{return await (await navigator.storage.getDirectory()).getDirectoryHandle('vector-music-v3',{create});}
  catch(error){if(!create&&error.name==='NotFoundError')return null;throw error;}
}
export function validateRecord(record){
  if(!record||!/^(?:core|[A-Z]{2}[a-f0-9]{32})$/.test(record.name)||!/^[a-f0-9]{64}$/.test(record.sha256)||record.filename!==`${record.name}-${record.sha256}.leveldb`||!Number.isSafeInteger(record.size)||record.size<48||record.size>MAX_SHARD)throw new Error('Invalid cache record');
  return record;
}
export async function verifiedFile(record,directory){
  validateRecord(record);
  const file=directory?await(await directory.getFileHandle(record.filename)).getFile():memoryCorpus.get(record.filename);
  if(!file||file.size!==record.size||await sha256(file)!==record.sha256)throw new Error(`Cached shard missing or changed: ${record.name}`);
  return file;
}
export async function importShard(file, persistent = false, expected = null) {
  if (!NAME.test(file.name) || !file.size || file.size > MAX_SHARD) throw new Error('Expected a v3 regional shard name and at most 64 MiB');
  const name = file.name.replace(/^v3_/,'').replace(/\.leveldb$/,'');
  if (expected && (expected.name!==name || expected.size!==file.size)) throw new Error('Shard differs from imported manifest');
  const start = performance.now();
  const summary = await new SSTable(file).inspect();
  if(!summary.leaves || summary.leaves>1000 || !summary.metadata || summary.references!==summary.metadata)throw new Error('Shard structure is not compatible with v3');
  const digest = await sha256(file);
  if(expected?.sha256 && digest!==expected.sha256)throw new Error('Shard SHA-256 mismatch');
  const filename=`${name}-${digest}.leveldb`;
  const record = {name,sha256:digest,size:file.size,filename,summary,importMs:performance.now()-start};
  if(expected?.source)record.provenance={source:expected.source,object:expected.object,generation:expected.generation,crc32c:expected.crc32c,md5Hash:expected.md5Hash};
  if (persistent) {
    if(!navigator.storage?.getDirectory)throw new Error('OPFS unavailable; select session-only memory storage');
    const estimate = await navigator.storage.estimate();
    if(Number.isFinite(estimate.quota) && estimate.quota - (estimate.usage || 0) < file.size * 2)throw new Error('Not enough estimated quota for atomic cache write');
    const directory = await corpusDirectory(true);
    const handle = await directory.getFileHandle(filename,{create:true});
    const writable = await handle.createWritable();
    await file.stream().pipeTo(writable);
    const index = await directory.getFileHandle(`${name}-${digest}.json`,{create:true});
    const writer = await index.createWritable();
    await writer.write(JSON.stringify(record)); await writer.close();
  } else {memoryCorpus.set(filename,file);memoryRecords.set(filename,record);}
  return record;
}

export async function cachedShards() {
  const valid=[],errors=[];
  for(const record of memoryRecords.values()){
    try{valid.push({record,file:await verifiedFile(record,null),storage:'memory',indexName:null});}
    catch(error){errors.push({name:record.name,indexName:null,error:error.message});}
  }
  let directory;
  try{
    directory=await corpusDirectory();if(!directory)return {valid,errors};
    for await(const [indexName,handle]of directory.entries())if(indexName.endsWith('.json')&&indexName!=='active-corpus.json'){
      try{
        const index=await handle.getFile();if(index.size>64*1024)throw new Error('Oversized cache record');
        const record=validateRecord(JSON.parse(await index.text())),file=await verifiedFile(record,directory);
        valid.push({record,file,storage:'opfs',indexName});
      }catch(error){errors.push({indexName,error:error.message});}
    }
  }catch(error){errors.push({indexName:null,error:error.message});}
  return {valid,errors};
}

export async function fetchManifest(url) {
  const name=objectName(url);
  if(!name.endsWith('/manifest.json'))throw new Error('Only official v3 manifests are accepted');
  return boundedJson(objectUrl(name,true));
}
