import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {detectorInput,pcmWav,resampler} from '../audio-front.mjs';
import {detectorRuntime,runMusicGate} from '../detector-runtime.mjs';
import {recognizePcm} from '../recognize.mjs';

test('detector spectrum is 214x257 magnitude with DC and Nyquist and no padding',()=>{
  const samples=new Float32Array(55125).fill(1),input=detectorInput(samples);
  assert.equal(input.length,54998);assert.ok(Math.abs(input[0]-512*.54)<1e-4);assert.ok(Math.abs(input[256])<1e-5);
  assert.throws(()=>detectorInput(new Float32Array(55124)),/five-second/);
});
test('CPU gate runs lazily over actual resampled length and uses strict widened stop comparison',async()=>{
  let calls=0;const probabilities=[.1,Math.fround(.999),1],detector={stopAbove:.999,windowCount:n=>n<55125?0:Math.floor((n-55125)/11025)+1,windowOffset:i=>i*11025,eval:()=>probabilities[calls++],shouldStop:p=>p>.999,passes:(best,threshold)=>best>=Math.fround(threshold)};
  const result=await runMusicGate(new Float32Array(132301),detector);assert.equal(result.nominalWindows,8);assert.equal(result.evaluatedWindows,2);assert.equal(calls,2);assert.equal(result.earlyStopped,true);assert.equal(result.passed,true);
  await assert.rejects(runMusicGate(new Float32Array(33075),detector),/five real/);
});
test('CPU-gated three-second recognition rejects rather than padding or switching mode',async()=>{
  await assert.rejects(recognizePcm(new Int16Array(48000),{mode:'cpu-gated',seconds:3}),/No padding/);
});
test('shared detector and schedule ABI classifies supplied music, noise and silence offline',async t=>{
  let wasm,library,convert,wav;
  try{wasm=await readFile(new URL('../nnfp.wasm',import.meta.url));library=new Blob([await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url))]);convert=await resampler(await readFile(new URL('../resample.wasm',import.meta.url)));wav=pcmWav(await readFile(new URL('../../data/test_audio/cumbia_30s_16k.wav',import.meta.url)));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional model/audio fixtures absent');return;}
  const exports=WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map(item=>item.name);if(!exports.includes('nnfp_music_gate_window_count')){t.skip('Copy current shared detector/schedule WASM first');return;}
  const detector=await detectorRuntime(wasm,library);
  try{
    assert.equal(detector.windowCount(66140),1);assert.equal(detector.windowCount(66150),2);assert.equal(detector.windowCount(133404),8);
    assert.equal(detector.shouldStop(Math.fround(.999)),true);
    const music=await runMusicGate(convert(wav.slice(0,80000),true),detector);assert.equal(music.passed,true);
    const silence=await runMusicGate(new Float32Array(55125),detector);assert.equal(silence.passed,false);assert.ok(Math.abs(silence.maximum-.00246161)<5e-6);
    let seed=0x12345678;const noise=new Int16Array(80000);for(let i=0;i<noise.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;noise[i]=(seed>>>0)%24001-12000;}
    assert.equal((await runMusicGate(convert(noise,true),detector)).passed,false);
  }finally{detector.close();wav.fill(0);}
});
