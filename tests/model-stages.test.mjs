import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {normalizeSpectrogram,periodicBinary} from '../preprocess.mjs';
import {modelStages} from '../model-stages.mjs';
import {extractEmbeddedRegion} from '../model-region.mjs';

test('recovered periodic helper semantics use flattened tiled operands',()=>{
  const left=Float32Array.of(1,2,3,4),right=Float32Array.of(2,1);
  assert.deepEqual([...periodicBinary(left,right,'squareDifference')],[1,1,1,9]);
  assert.deepEqual([...periodicBinary(left,right,'multiply')],[2,2,6,4]);
  assert.deepEqual([...periodicBinary(left,right,'add')],[3,3,5,5]);
  assert.throws(()=>periodicBinary(left,Float32Array.of(1,2,3),'add'),/tiled/);
});
test('portable normalization handles constant input without inventing audio padding',()=>{
  const result=normalizeSpectrogram(new Float32Array(21504).fill(1));
  assert.equal(result.mean,1);assert.equal(result.variance,0);assert.equal(result.inverseStd,10000);
  assert.ok(result.output.every(value=>value===0));
  assert.throws(()=>normalizeSpectrogram(new Float32Array(21503)),/1x42x512/);
});
test('WASM recovered stages have no imports and handle zero input',async t=>{
  let wasm;
  try{wasm=await readFile(new URL('../distance.wasm',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Build WASM first');return;}
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)),[]);
  const stages=await modelStages(wasm);
  const result=stages(new Float32Array(21504),new Float32Array(64).fill(1));
  assert.ok(result.normalized.every(v=>v===0));assert.ok(result.patches.every(v=>v===0));assert.ok(result.firstConvolution.every(v=>v===0));
  assert.equal(result.recognizerReady,false);
});
test('WASM normalization, exact patches and fused first convolution match native fixtures',async t=>{
  let library,report,wasm;
  try{
    library=await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url));
    report=JSON.parse(await readFile(new URL('../../artifacts/wasm/aot-prefix-probe.json',import.meta.url)));
    wasm=await readFile(new URL('../distance.wasm',import.meta.url));
  }catch(error){if(error.code!=='ENOENT')throw error;t.skip('Run npm run build:wasm and npm run probe:prefix with local pinned artifacts');return;}
  const {firstLayerWeights}=await extractEmbeddedRegion(new Blob([library]));
  const run=await modelStages(wasm),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  for(const seed of [0,1]){
    const input=Float32Array.from({length:21504},(_,i)=>Math.fround(((i*(17+seed*2)+seed*131)%997)/997));
    const output=run(input,firstLayerWeights);
    for(const [stage,values] of [['normalized',output.normalized],['patches',output.patches],['conv1',output.firstConvolution]]){
      const reference=await readFile(new URL(`../../artifacts/wasm/aot-${stage}-${seed}.f32le`,import.meta.url));
      assert.equal(hash(reference),report.find(row=>row.seed===seed&&row.stage===stage).outputSha256);
      assert.equal(reference.length,values.byteLength);
      for(let i=0;i<values.length;i++)assert.equal(values[i],reference.readFloatLE(i*4),`${stage} seed ${seed} index ${i}`);
    }
  }
});
