import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {recognizeWav} from '../recognize.mjs';
test('computed PCM to metadata matches known track without oracle embeddings or network',async t=>{
  let model,resample,library,configFile,corpus,wav;
  try{model=await readFile(new URL('../nnfp.wasm',import.meta.url));resample=await readFile(new URL('../resample.wasm',import.meta.url));library=new Blob([await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url))]);configFile=new Blob([await readFile(new URL('../../downloads/extracted/res/raw/v3_config_tah',import.meta.url))]);corpus=[{name:'US0b8898e9bbb74fb3fee84e586c0219a4',file:new Blob([await readFile(new URL('../../data/shards/v3_US0b8898e9bbb74fb3fee84e586c0219a4.leveldb',import.meta.url))]),summary:{ahCodes:517382}}];wav=new Blob([await readFile(new URL('../../data/test_audio/cumbia_30s_16k.wav',import.meta.url))]);}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional compiled kernels/pinned audio fixture absent');return;}
  const result=await recognizeWav(wav,{library,configFile,corpus,seconds:3,assets:{model,resample}});
  assert.equal(result.status,'MATCH');assert.equal(result.best.metadata.id1,'-0knL39JEWs');assert.equal(result.best.offset,20);assert.equal(result.embeddingCount,2);assert.equal(result.zeroPadding,false);assert.equal(result.originalMusicGateEnabled,false);
  assert.equal(result.populationEstimate,520558.875);assert.equal(result.populationEstimatorDifferentialVerified,true);
});
