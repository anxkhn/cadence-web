import {readFile,mkdir,access} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=resolve(import.meta.dirname,'..'),directory=resolve(root,'resampler'),vendor=resolve(directory,'vendor');
const files={
  'src/resample.c':'0ba3ca99fe67df85310983e7577eef6556cc5979',
  'src/filterkit.c':'d4360a4e21610dc95e1eb02ba2eb7db82b9d8caa',
  'src/resamplesubs.c':'849d160e9f10819d10921a2d104ccf8ce758ff5d',
  'src/resample_defs.h':'a361f5d0b0dcbc86851b255a1c09c189f99cba55',
  'src/filterkit.h':'eb33b43280b48ac2f48f29e7e78243260ba474f1',
  'include/libresample.h':'0750fbbf87be406f3501314dea0cbe88b8b9e953'
};
for(const [name,expected]of Object.entries(files)){
  const path=resolve(vendor,name);
  let bytes;
  try{bytes=await readFile(path);}catch(error){if(error.code!=='ENOENT')throw error;throw new Error(`Vendored libresample source missing: ${path}. Expected commit 7cb7f9c3f72d4e6774d964dc324af827192df7c3.`);}
  const digest=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  if(digest!==expected)throw new Error(`Vendored source differs from pinned upstream Git blob: ${name}`);
}
const run=(command,args,env=process.env)=>{const result=spawnSync(command,args,{encoding:'utf8',env});if(result.status!==0)throw new Error(result.stderr||`${command} failed`);return result.stdout.trim();};
const sysroot=run('rustc',['--print','sysroot']),host=/^host: (.+)$/m.exec(run('rustc',['-vV']))[1],linker=resolve(sysroot,`lib/rustlib/${host}/bin/rust-lld`);
await access(linker);
await mkdir(resolve(directory,'build'),{recursive:true});
const objects=[];
for(const file of ['src/resample.c','src/filterkit.c','src/resamplesubs.c','runtime.c']){
  const source=file==='runtime.c'?resolve(directory,file):resolve(vendor,file),object=resolve(directory,'build',`${basename(file)}.o`);objects.push(object);
  run('clang',['--target=wasm32','-O2','-ffreestanding','-fno-builtin','-nostdinc','-I',resolve(directory,'include'),'-I',resolve(vendor,'include'),'-I',resolve(vendor,'src'),'-c',source,'-o',object]);
}
const destination=resolve(root,'resample.wasm');
run(linker,['-flavor','wasm','--no-entry','--allow-undefined','--export-memory','--export=rs_alloc','--export=rs_reset','--export=rs_whole','--initial-memory=2097152','--max-memory=33554432','-o',destination,...objects],{...process.env,DYLD_LIBRARY_PATH:resolve(sysroot,'lib')});
const module=new WebAssembly.Module(await readFile(destination)),imports=WebAssembly.Module.imports(module);
if(imports.some(item=>item.module!=='env'||!['sin','sqrt','floor','ceil'].includes(item.name)))throw new Error(`Unexpected resampler host import: ${JSON.stringify(imports)}`);
console.log(JSON.stringify({sourceCommit:'7cb7f9c3f72d4e6774d964dc324af827192df7c3',license:'BSD',destination,imports},null,2));
