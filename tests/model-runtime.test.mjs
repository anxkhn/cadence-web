import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {modelRuntime} from '../model-runtime.mjs';
test('shared portable-model ABI computes real captured input without replay',async t=>{
  let wasm,library,input,reference;
  try{wasm=await readFile(new URL('../nnfp.wasm',import.meta.url));library=await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url));input=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_in.f32',import.meta.url));reference=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_out.f32',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Shared WASM or pinned capture unavailable');return;}
  const model=await modelRuntime(wasm,new Blob([library]));
  try{const result=model.infer(Float32Array.from({length:21504},(_,i)=>input.readFloatLE(i*4)));let dot=0,a=0,b=0;for(let i=0;i<96;i++){const expected=reference.readFloatLE(i*4);dot+=result[i]*expected;a+=result[i]*result[i];b+=expected*expected;}assert.ok(dot/Math.sqrt(a*b)>=0.9999);}
  finally{model.close();}
});
