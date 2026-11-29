import {sha256} from '../config.mjs';

export function fakeOpfs(t){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator'),files=new Map();let beforeWrite=null,failClose=false;
  const missing=name=>Object.assign(new Error(`Missing ${name}`),{name:'NotFoundError'});
  const handle=name=>({
    async getFile(){if(!files.has(name))throw missing(name);return new File([files.get(name)],name);},
    async createWritable(){let staged;return {async write(value){staged=value;beforeWrite?.(name);},async close(){if(failClose)throw new Error('Injected commit failure');files.set(name,staged);},async abort(){staged=null;}};},
  });
  const directory={async *entries(){for(const name of files.keys())yield [name,handle(name)];},async getFileHandle(name,options){if(!options?.create&&!files.has(name))throw missing(name);return handle(name);},async removeEntry(name){if(!files.has(name))throw missing(name);files.delete(name);}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>directory})}}});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'navigator',previous);else Reflect.deleteProperty(globalThis,'navigator');});
  return {files,setBeforeWrite:callback=>beforeWrite=callback,setFailClose:value=>failClose=value};
}
export async function fixtureRecord(fs,name,marker=1,{release='20261122-030037',generation='100'}={}){
  const bytes=new Uint8Array(48).fill(marker),digest=await sha256(new Blob([bytes])),filename=`${name}-${digest}.leveldb`;
  const object=name==='core'?'static/tree_core_shard':`updatable_db_v3/${release}/${name}`;
  const entry={name,sha256:digest,size:bytes.length,filename,provenance:{object,generation,source:'test fixture'}};
  fs.files.set(filename,bytes);fs.files.set(`${name}-${digest}.json`,JSON.stringify(entry));return entry;
}
