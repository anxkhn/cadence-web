import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {filePcm,quantize} from '../audio-source.mjs';
import {pcmWav} from '../audio-front.mjs';
import {ByteCache} from '../matcher.mjs';

test('browser quantization clips finite samples and rejects nonfinite audio',()=>{
  assert.deepEqual([...quantize(Float32Array.of(-2,-1,0,.5,1,2))],[-32768,-32768,0,16384,32767,32767]);
  assert.throws(()=>quantize(Float32Array.of(NaN)),/finite/);
});
test('local player ranges preserve exact verified PCM and never pad short files',async t=>{
  let bytes;try{bytes=await readFile(new URL('../../data/test_audio/cumbia_30s_16k.wav',import.meta.url));}catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional supplied WAV absent');return;}
  const expected=pcmWav(bytes),file=new Blob([bytes]),output=await filePcm(file,3,5);
  assert.deepEqual(output.pcm,expected.slice(80000,128000));assert.equal(output.captureFrontendDifferentialVerified,true);
  await assert.rejects(filePcm(file,5,28),/real seconds/);
});
test('shared lookup cache enforces byte budget and refreshes recently used entries',()=>{
  const cache=new ByteCache(8);cache.set('a',1,4);cache.set('b',2,4);assert.equal(cache.get('a'),1);cache.set('c',3,4);
  assert.equal(cache.get('b'),undefined);assert.equal(cache.get('a'),1);assert.equal(cache.bytes,8);
  cache.set('a',4,2);assert.equal(cache.bytes,6);cache.set('too-large',5,9);assert.equal(cache.get('too-large'),undefined);
});
test('browser-decoded files tolerate decodeAudioData detaching its input buffer',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'OfflineAudioContext'),values=new Float32Array(80000).fill(.25);
  Object.defineProperty(globalThis,'OfflineAudioContext',{configurable:true,value:class {
    async decodeAudioData(buffer){structuredClone(buffer,{transfer:[buffer]});return {sampleRate:16000,length:80000,numberOfChannels:1,getChannelData:()=>values};}
  }});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'OfflineAudioContext',descriptor);else Reflect.deleteProperty(globalThis,'OfflineAudioContext');});
  const output=await filePcm(new Blob([Uint8Array.of(1,2,3)]),5);
  assert.equal(output.pcm[0],8192);assert.equal(output.captureFrontendDifferentialVerified,false);assert.ok(values.every(value=>value===0));
});
