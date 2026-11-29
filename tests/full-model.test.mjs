import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fullModel} from '../full-model.mjs';
import {extractModelParameters} from '../model-region.mjs';
test('complete portable NNFP graph meets native cosine target on real captured input',async t=>{
  let library,inputBytes,reference,wasm;
  try{
    library=await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url));
    inputBytes=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_in.f32',import.meta.url));
    reference=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_out.f32',import.meta.url));
    wasm=await readFile(new URL('../distance.wasm',import.meta.url));
  }catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional pinned model/native capture unavailable');return;}
  const {parameters}=await extractModelParameters(new Blob([library]));
  const model=await fullModel(wasm,parameters),input=Float32Array.from({length:21504},(_,i)=>inputBytes.readFloatLE(i*4));
  try{
    const result=model.infer(input);let dot=0,a=0,b=0,max=0;
    for(let i=0;i<96;i++){const expected=reference.readFloatLE(i*4);dot+=result[i]*expected;a+=result[i]*result[i];b+=expected*expected;max=Math.max(max,Math.abs(result[i]-expected));}
    assert.ok(dot/Math.sqrt(a*b)>=0.9999);assert.ok(max<2e-6);
    assert.ok(model.memoryBytes>=parameters.byteLength&&model.memoryBytes<16*1024*1024);
    assert.throws(()=>model.infer(new Float32Array(21503)),/model-domain/);
  }finally{model.close();}
  assert.throws(()=>model.infer(input),/open model/);
});

test('SIMD model stays within native cosine tolerance on the same captured tensor',async t=>{
  let library,inputBytes,reference,wasm;
  try{
    library=await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url));
    inputBytes=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_in.f32',import.meta.url));
    reference=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_out.f32',import.meta.url));
    wasm=await readFile(new URL('../distance-simd.wasm',import.meta.url));
  }catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional SIMD build or pinned native capture absent');return;}
  if(!WebAssembly.validate(wasm)){t.skip('SIMD128 is unavailable in this runtime');return;}
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)),[]);
  const {parameters}=await extractModelParameters(new Blob([library]));
  const model=await fullModel(wasm,parameters);
  try{
    const input=Float32Array.from({length:21504},(_,i)=>inputBytes.readFloatLE(i*4)),output=model.infer(input);
    let dot=0,a=0,b=0;
    for(let i=0;i<96;i++){const expected=reference.readFloatLE(i*4);dot+=output[i]*expected;a+=output[i]*output[i];b+=expected*expected;}
    assert.ok(dot/Math.sqrt(a*b)>=0.9999);
  }finally{model.close();}
});
