import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {staticServer} from '../tools/serve.mjs';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {PUBLIC_ASSETS} from '../static-assets.mjs';

test('static server allowlists public assets, methods and loopback Host',async()=>{
  const server=staticServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const get=(path,host=`127.0.0.1:${port}`,method='GET')=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path,method,headers:{Host:host}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode,headers:res.headers}));});req.on('error',reject);req.end();
  });
  try{
    assert.equal((await get('/')).status,200);assert.equal((await get('/app.mjs')).status,200);
    for(const path of ['/AGENTS.md','/.env','/package.json','/tools/serve.mjs','/tests/parser.test.mjs','/../AGENTS.md','/%2e%2e/AGENTS.md','/gpu/../AGENTS.md','/api/v1/recognize'])assert.equal((await get(path)).status,404,path);
    assert.equal((await get('/',`attacker.example:${port}`)).status,403);
    assert.equal((await get('/',`127.0.0.1:${port}`,'POST')).status,405);
    const response=await get('/index.html');assert.equal(response.headers['x-content-type-options'],'nosniff');assert.match(response.headers['content-security-policy'],/wasm-unsafe-eval/);assert.doesNotMatch(response.headers['content-security-policy'],/\s'unsafe-eval'/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test('classic service worker stays upgrade-compatible and caches the deployment allowlist',async()=>{
  const listeners={};let assets,installation;
  runInNewContext(await readFile(new URL('../sw.js',import.meta.url),'utf8'),{self:{addEventListener:(type,handler)=>listeners[type]=handler,skipWaiting(){}},caches:{open:async()=>({addAll:async files=>assets=Array.from(files)})}});
  listeners.install({waitUntil:promise=>installation=promise});await installation;
  assert.deepEqual(assets,PUBLIC_ASSETS);assert.ok(!assets.some(path=>path.includes('AGENTS')||path.includes('tools/')));
});
