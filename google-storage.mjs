const ROOT='https://storage.googleapis.com/storage/v1/b/music-iq-db/o';
const OBJECT=/^(?:updatable_db_v3\/[0-9]{8}-[0-9]{6}\/(?:manifest\.json|[A-Z]{2}[a-f0-9]{32})|static\/tree_core_shard)$/;
export function objectUrl(name,media=false,generation=null){
  if(!OBJECT.test(name))throw new Error('Unsupported Google corpus object name');
  const url=new URL(`${ROOT}/${encodeURIComponent(name)}`);
  if(media)url.searchParams.set('alt','media');
  if(generation!==null){if(!/^[0-9]{1,30}$/.test(String(generation)))throw new Error('Invalid object generation');url.searchParams.set('generation',String(generation));}
  return url.href;
}
export function objectName(url){
  const parsed=new URL(url);
  if(parsed.origin!=='https://storage.googleapis.com'||parsed.username||parsed.password||parsed.search||parsed.hash||!parsed.pathname.startsWith('/music-iq-db/'))throw new Error('Corpus URL must use the official HTTPS bucket');
  const name=parsed.pathname.slice('/music-iq-db/'.length);
  if(!OBJECT.test(name))throw new Error('Only official v3 corpus objects are supported');
  return name;
}
export async function boundedJson(url,signal){
  const response=await fetch(url,{mode:'cors',credentials:'omit',signal:signal||AbortSignal.timeout(15000)});
  if(!response.ok||response.type==='opaque')throw new Error(`Google Storage HTTP ${response.status}`);
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const{value,done}=await reader.read();if(done)break;size+=value.length;if(size>1024*1024)throw new Error('Google JSON response exceeds budget');chunks.push(value);}}
  finally{await reader.cancel();}
  return JSON.parse(await new Blob(chunks).text());
}
export async function latestManifest(signal,year=new Date().getUTCFullYear()){
  if(!Number.isInteger(year)||year<2000||year>9999)throw new Error('Invalid release year');
  for(const candidate of [year,year-1]){
    const releases=[];let pageToken;
    for(let page=0;page<3;page++){
      const url=new URL(ROOT);url.searchParams.set('prefix',`updatable_db_v3/${candidate}`);url.searchParams.set('delimiter','/');url.searchParams.set('maxResults','1000');
      if(pageToken)url.searchParams.set('pageToken',pageToken);
      const result=await boundedJson(url.href,signal);
      for(const prefix of result.prefixes||[]){const match=/^updatable_db_v3\/([0-9]{8}-[0-9]{6})\/$/.exec(prefix);if(match)releases.push(match[1]);}
      pageToken=result.nextPageToken;if(!pageToken)break;if(page===2)throw new Error('Release listing exceeds page budget');
    }
    if(releases.length){const release=releases.sort().at(-1);const name=`updatable_db_v3/${release}/manifest.json`;return {release,object:name,manifest:await boundedJson(objectUrl(name,true),signal)};}
  }
  throw new Error('No v3 releases found in bounded listing');
}
export function selectPacks(manifest,country='US',includeCore=true){
  if(!/^[A-Z]{2}$/.test(country)||!Array.isArray(manifest.packs))throw new Error('Invalid country or manifest');
  const seen=new Set(),packs=[];
  for(const pack of manifest.packs){
    if(pack.name!=='core'&&!pack.name?.startsWith(country))continue;
    if(pack.name==='core'&&!includeCore)continue;
    if(!/^(?:core|[A-Z]{2}[a-f0-9]{32})$/.test(pack.name)||seen.has(pack.name)||!Number.isSafeInteger(pack.size)||pack.size<=0||pack.size>64*1024*1024||!Array.isArray(pack.download_urls)||!pack.download_urls.length)throw new Error('Invalid selected corpus pack');
    const name=objectName(pack.download_urls[0]);
    if(pack.name==='core'?name!=='static/tree_core_shard':!name.endsWith(`/${pack.name}`))throw new Error('Pack name differs from its object URL');
    seen.add(pack.name);packs.push({...pack,object:name});
  }
  if(!packs.some(pack=>pack.name.startsWith(country))||packs.length>28)throw new Error('Country selection is empty or exceeds pack budget');
  return packs;
}
export async function objectMetadata(name,signal,generation=null){
  const metadata=await boundedJson(objectUrl(name,false,generation),signal);
  const size=Number(metadata.size);
  if(metadata.bucket!=='music-iq-db'||metadata.name!==name||!Number.isSafeInteger(size)||size<=0||size>64*1024*1024||typeof metadata.crc32c!=='string'||!metadata.generation||generation!==null&&metadata.generation!==String(generation))throw new Error('Invalid corpus object metadata');
  objectUrl(name,true,metadata.generation);
  return {...metadata,size};
}
const TABLE=Uint32Array.from({length:256},(_,value)=>{let crc=value;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0x82f63b78:0);return crc>>>0;});
export class Crc32c{
  constructor(){this.value=0xffffffff;}
  update(bytes){let crc=this.value;for(const byte of bytes)crc=(crc>>>8)^TABLE[(crc^byte)&255];this.value=crc>>>0;}
  digest(){return (this.value^0xffffffff)>>>0;}
}
export function metadataCrc(value){
  const bytes=Uint8Array.from(atob(value),character=>character.charCodeAt(0));
  if(bytes.length!==4)throw new Error('Invalid Google CRC32C metadata');
  return new DataView(bytes.buffer).getUint32(0,false);
}
export async function downloadPack(pack,{signal,onProgress=()=>{},generation=null}={}){
  const metadata=await objectMetadata(pack.object,signal,generation);
  if(metadata.size!==pack.size)throw new Error('Object size differs from manifest');
  if(pack.name!=='core'&&metadata.md5Hash){const hex=[...Uint8Array.from(atob(metadata.md5Hash),c=>c.charCodeAt(0))].map(v=>v.toString(16).padStart(2,'0')).join('');if(hex!==pack.name.slice(2))throw new Error('Object MD5 differs from pack name');}
  const response=await fetch(objectUrl(pack.object,true,metadata.generation),{mode:'cors',credentials:'omit',signal:signal||AbortSignal.timeout(120000)});
  if(!response.ok||response.type==='opaque')throw new Error(`Corpus download HTTP ${response.status}`);
  const reader=response.body.getReader(),chunks=[],crc=new Crc32c();let size=0;
  try{while(true){const{value,done}=await reader.read();if(done)break;size+=value.length;if(size>pack.size)throw new Error('Corpus download exceeds expected size');crc.update(value);chunks.push(value);onProgress(size,pack.size);}}
  finally{await reader.cancel();}
  if(size!==pack.size||crc.digest()!==metadataCrc(metadata.crc32c))throw new Error('Corpus download size/CRC32C mismatch');
  return {file:new File(chunks,`v3_${pack.name}.leveldb`),metadata,source:objectUrl(pack.object,true,metadata.generation)};
}
