import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extractEmbeddedRegion} from '../model-region.mjs';
test('model artifact extraction never treats arbitrary bytes as trained weights',async()=>{
  await assert.rejects(extractEmbeddedRegion(new Blob([new Uint8Array(64)])),/pinned/);
  await assert.rejects(extractEmbeddedRegion({size:7*1024*1024}),/budget/);
});
test('browser-compatible extraction recovers identical pinned regions from both ELF architectures',async t=>{
  const results=[];
  for(const architecture of ['arm64-v8a','x86_64']){
    let bytes;
    try{bytes=await readFile(new URL(`../../downloads/extracted/lib/${architecture}/libsense_nnfp_v3.so`,import.meta.url));}
    catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional pinned native artifacts absent');return;}
    const result=await extractEmbeddedRegion(new Blob([bytes]));
    assert.equal(result.architecture,architecture);assert.equal(result.bytes,3547136);assert.equal(result.recognizerReady,false);
    results.push(result.region);
  }
  assert.deepEqual(results[0],results[1]);
});
