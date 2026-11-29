import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PUBLIC_ASSETS,APP_CSP} from '../static-assets.mjs';
const root=resolve(import.meta.dirname,'..');
const allowed=new Set(PUBLIC_ASSETS.map(path=>path.slice(1)));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
export function staticServer({isolate=false,dir=root,modelFiles=null}={}){
  const serveRoot=resolve(dir);
  return createServer(async(req,res)=>{
    const port=res.socket.localPort;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',APP_CSP);
    res.setHeader('Cache-Control','no-cache');
    if(isolate){res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');}
    if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host)){res.writeHead(403);res.end('Host not allowed');return;}
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'});res.end('Static assets only');return;}
    try{
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      let file;
      if(modelFiles&&Object.prototype.hasOwnProperty.call(modelFiles,pathname)){
        file=modelFiles[pathname];
      }else{
        if(!allowed.has(pathname))throw new Error('Not public');
        file=resolve(serveRoot,pathname==='/'?'index.html':pathname.slice(1));
      }
      const data=await readFile(file);
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Content-Length':data.length});
      res.end(req.method==='HEAD'?undefined:data);
    }catch{res.writeHead(404);res.end('Not found');}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const args=process.argv.slice(2);
  let dir=root,modelDir=process.env.CADENCE_MODEL_DIR||null,isolate=false;
  const positional=[];
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(arg==='--dir'&&args[i+1]){dir=resolve(args[++i]);}
    else if(arg.startsWith('--dir=')){dir=resolve(arg.slice('--dir='.length));}
    else if(arg==='--model-dir'&&args[i+1]){modelDir=args[++i];}
    else if(arg.startsWith('--model-dir=')){modelDir=arg.slice('--model-dir='.length);}
    else if(arg==='--isolate'){isolate=true;}
    else if(!arg.startsWith('--')){positional.push(arg);}
  }
  const port=Number(positional[0]||8793);
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Expected a loopback port from 1024 to 65535');
  const modelFiles=modelDir?{
    '/model/libsense_nnfp_v3.so':resolve(modelDir,'libsense_nnfp_v3.so'),
    '/model/v3_config_tah':resolve(modelDir,'v3_config_tah'),
  }:null;
  staticServer({isolate,dir,modelFiles}).listen(port,'127.0.0.1',()=>console.log(`Cadence static app at http://127.0.0.1:${port}/ (dir=${dir}${modelFiles?', local /model enabled':''}). No recognition endpoint.`));
}
