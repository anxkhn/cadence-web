import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {APP_CSP,PUBLIC_ASSETS} from '../static-assets.mjs';
const CACHE_LINE=/^const CACHE='[^']*';$/m;

// Hashes every shipped file except the worker itself, so any asset change yields a new cache name.
export function staticVersion(files){
  const hash=createHash('sha256');
  for(const [path,bytes]of [...files].sort(([a],[b])=>a<b?-1:a>b?1:0)){if(path==='./sw.js')continue;hash.update(path);hash.update('\0');hash.update(createHash('sha256').update(bytes).digest());}
  return `cadence-static-${hash.digest('hex').slice(0,16)}`;
}
export function stampWorker(source,version){
  if(!CACHE_LINE.test(source))throw new Error('sw.js has no CACHE constant to stamp');
  return source.replace(CACHE_LINE,`const CACHE='${version}';`);
}
export async function buildStatic(destination,{source=new URL('../',import.meta.url)}={}){
  const files=new Map();
  for(const asset of PUBLIC_ASSETS)if(asset!=='./')files.set(asset,await readFile(new URL(asset.slice(2),source)));
  const version=staticVersion(files);
  files.set('./sw.js',Buffer.from(stampWorker(files.get('./sw.js').toString('utf8'),version)));
  for(const [asset,bytes]of files){const output=resolve(destination,asset);await mkdir(resolve(output,'..'),{recursive:true});await writeFile(output,bytes);}
  return {version,files:files.size};
}
function parseArgs(args){
  let modelDir=process.env.CADENCE_MODEL_DIR||null;
  const positional=[];
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(arg==='--model-dir'&&args[i+1]){modelDir=args[++i];}
    else if(arg.startsWith('--model-dir=')){modelDir=arg.slice('--model-dir='.length);}
    else if(!arg.startsWith('--')){positional.push(arg);}
  }
  return {destination:resolve(positional[0]||resolve(import.meta.dirname,'../dist')),modelDir:modelDir?resolve(modelDir):null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {destination,modelDir}=parseArgs(process.argv.slice(2));
  const {version,files}=await buildStatic(destination);
  if(modelDir){
    const targetModelDir=resolve(destination,'model');
    await mkdir(targetModelDir,{recursive:true});
    await copyFile(resolve(modelDir,'libsense_nnfp_v3.so'),resolve(targetModelDir,'libsense_nnfp_v3.so'));
    await copyFile(resolve(modelDir,'v3_config_tah'),resolve(targetModelDir,'v3_config_tah'));
    const headers=[
      '/*',
      '  X-Content-Type-Options: nosniff',
      '  Referrer-Policy: no-referrer',
      `  Content-Security-Policy: ${APP_CSP}`,
      '  Permissions-Policy: microphone=(self)',
      '',
      '/sw.js',
      '  Cache-Control: no-cache',
      '',
      '/index.html',
      '  Cache-Control: no-cache',
      '',
      '/model/*',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
    ].join('\n');
    await writeFile(resolve(destination,'_headers'),headers,'utf8');
    console.log(`${files} static files + _headers + /model/ bundle ready at ${destination}, cache ${version}.`);
  }else{
    console.log(`${files} public static files ready at ${destination}, cache ${version}. No model weights or user data included.`);
  }
}
