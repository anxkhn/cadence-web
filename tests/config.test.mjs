import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseConfig,asymmetricDistances,partitionCount,candidateRerankCount,sha256} from '../config.mjs';
import {distanceKernel} from '../distance.mjs';

test('AH distance lookup uses all twelve eight-dimensional subspaces',()=>{
  const q=new Float32Array(96).fill(1),c=new Float32Array(24576);
  const lookup=asymmetricDistances(q,c);
  assert.equal(lookup.length,3072);
  assert.ok(lookup.every(x=>x===8));
  assert.throws(()=>asymmetricDistances(new Float32Array(97),c),/Invalid/);
});
test('partition count defaults to 20 and ignores matcher field 2',()=>{
  assert.equal(partitionCount(new Uint8Array()),20);
  for(const value of [10,30,40,60])assert.equal(partitionCount(Uint8Array.of(16,value)),20);
});
test('matcher field 5 overrides partition count with bounded scalar values',()=>{
  assert.equal(partitionCount(Uint8Array.of(16,60,40,30)),30);
  assert.throws(()=>partitionCount(Uint8Array.of(40,0)),/Invalid partition/);
  assert.throws(()=>partitionCount(Uint8Array.of(42,1,30)),/Invalid partition/);
});
test('matcher field 2 controls reranked tracks independently of partition count',()=>{
  for(const count of [10,40,60]){const bytes=Uint8Array.of(16,count,40,30);assert.equal(candidateRerankCount(bytes),count);assert.equal(partitionCount(bytes),30);}
  assert.throws(()=>candidateRerankCount(new Uint8Array()),/rerank/);
});
test('overlapping Blob hashes serialize their reads instead of retaining multiple large inputs',async()=>{
  let active=0,maximum=0;
  const blob={async arrayBuffer(){active++;maximum=Math.max(maximum,active);await new Promise(resolve=>setTimeout(resolve,5));active--;return new Uint8Array(48).buffer;}};
  const results=await Promise.all([sha256(blob),sha256(blob),sha256(blob)]);assert.equal(maximum,1);assert.ok(results.every(value=>value===results[0]&&value.length===64));
});

test('actual pinned config yields 1000 centroids and 12x256x8 codebooks',async t=>{
  let bytes;
  try {bytes=await readFile(new URL('../../downloads/extracted/res/raw/v3_config_tah',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional pinned Google config absent');return;}
  const config=await parseConfig(new Blob([bytes]));
  assert.equal(config.centroids.length,96000);
  assert.equal(config.codebooks.length,24576);
  assert.equal(config.partitionsToSearch,20);
  assert.equal(config.candidatesToRerank,40);
  const kernel=await distanceKernel(await readFile(new URL('../distance.wasm',import.meta.url)));
  const query=config.centroids.slice(0,96);
  const distances=kernel(query,config.centroids);
  assert.equal(distances[0],0);
  let maximumError=0;
  for(let row=0;row<1000;row++){
    let expected=0;
    for(let dim=0;dim<96;dim++){
      const delta=Math.fround(query[dim]-config.centroids[row*96+dim]);
      expected=Math.fround(expected+Math.fround(delta*delta));
    }
    maximumError=Math.max(maximumError,Math.abs(expected-distances[row]));
  }
  assert.equal(maximumError,0);
  bytes[10]^=1;
  await assert.rejects(parseConfig(new Blob([bytes])),/pinned/);
});
