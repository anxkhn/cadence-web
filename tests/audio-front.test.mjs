import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pcmWav,resampler,modelInputs} from '../audio-front.mjs';
test('two- and three-second inputs generate real NNFP windows without five-second padding',async t=>{
  let wasm;
  try{wasm=await readFile(new URL('../resample.wasm',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Build public resampler first');return;}
  const convert=await resampler(wasm);
  assert.equal(modelInputs(convert(new Int16Array(32000))).length,1);
  assert.equal(modelInputs(convert(new Int16Array(48000))).length,2);
  assert.throws(()=>pcmWav(new Uint8Array(4)),/PCM WAV/);
});
test('whole-buffer HQ resampling and frontend reproduce native model input',async t=>{
  let wasm,wav,reference;
  try{wasm=await readFile(new URL('../resample.wasm',import.meta.url));wav=await readFile(new URL('../../data/test_audio/cumbia_30s_16k.wav',import.meta.url));reference=await readFile(new URL('../../artifacts/audit-opus/capture/cumbia5hq_call00_in.f32',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional public resampler/native fixture absent');return;}
  const convert=await resampler(wasm),samples=convert(pcmWav(wav).slice(0,80000));
  assert.equal(samples.length,55126);
  const input=modelInputs(samples)[0];let error=0;for(let i=0;i<21504;i++)error=Math.max(error,Math.abs(input[i]-reference.readFloatLE(i*4)));
  assert.ok(error<2e-5,`Input maximum error ${error}`);
});
