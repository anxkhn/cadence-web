import test from 'node:test';
import assert from 'node:assert/strict';
import {modelBackend} from '../model-backend.mjs';

test('checked GPU backend matches CPU and falls back on device failure',async()=>{
  const values=new Float32Array(96).fill(.1),input=new Float32Array(21504),states=[];
  let failure=false,destroyed=0,closed=0;
  const model=await modelBackend(null,null,{backend:'auto',onBackend:state=>states.push(state),createCpu:async()=>({infer:()=>values.slice(),close:()=>closed++}),createGpu:async()=>({embed:async()=>{if(failure)throw new Error('device lost');return {embedding:values.slice()};},destroy:()=>destroyed++})});
  assert.deepEqual(await model.infer(input),values);assert.match(states.at(-1).reason,/CPU check passed/);
  failure=true;assert.deepEqual(await model.infer(input),values);assert.equal(states.at(-1).active,'CPU WASM');
  model.close();assert.equal(destroyed,1);assert.equal(closed,1);
});
test('GPU mismatch and unavailable GPU use verified CPU, never an external service',async()=>{
  for(const unavailable of [false,true]){
    const states=[],model=await modelBackend(null,null,{backend:'gpu',onBackend:state=>states.push(state),createCpu:async()=>({infer:()=>new Float32Array(96).fill(.5),close(){}}),createGpu:async()=>{if(unavailable)throw new Error('unavailable');return {embed:async()=>({embedding:new Float32Array(96)}),destroy(){}};}});
    assert.equal((await model.infer(new Float32Array(21504)))[0],.5);assert.equal(states.at(-1).active,'CPU WASM');model.close();
  }
});
test('every later GPU output is checked before accepting it',async()=>{
  for(const invalid of [Float32Array.of(NaN),new Float32Array(95),new Float32Array(96).fill(NaN)]){
    let gpuCalls=0,cpuCalls=0,destroyed=0;const expected=new Float32Array(96).fill(.25);
    const model=await modelBackend(null,null,{createCpu:async()=>({infer:()=>{cpuCalls++;return expected.slice();},close(){}}),createGpu:async()=>({embed:async()=>({embedding:++gpuCalls===1?expected.slice():invalid}),destroy:()=>destroyed++})});
    await model.infer(new Float32Array(21504));assert.deepEqual(await model.infer(new Float32Array(21504)),expected);
    assert.equal(cpuCalls,2);assert.equal(destroyed,1);model.close();
  }
});
