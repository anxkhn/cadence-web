import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {parseConfig,asymmetricDistances} from '../config.mjs';
import {quantizationFloor,retrieve,OBSERVED_STAGE1_HITS,rerankCandidates} from '../matcher.mjs';

test('d0 is a sequential float32 LUT minimum sum, not a real neighbor distance',()=>{
  const lookup=new Float32Array(3072).fill(100);let expected=0;
  for(let k=0;k<12;k++){lookup[k*256+7]=Math.fround(.1+k*.01);expected=Math.fround(expected+lookup[k*256+7]);}
  assert.equal(quantizationFloor(lookup),expected);assert.throws(()=>quantizationFloor(new Float32Array(12)),/lookup/);
});
test('stage-one retains 1001 hits and density uses sorted rank 201',async()=>{
  const query=new Float32Array(96),centroids=new Float32Array(96000),codebooks=new Float32Array(24576);
  for(let code=0;code<256;code++)codebooks[code*8]=code;
  const refs=new Uint32Array(1100),codes=new Uint8Array(1100*12);
  for(let i=0;i<1100;i++){refs[i]=i;codes[i*12]=1+i%255;}
  const shard={name:'synthetic',leaf:async id=>id===0?{refs,codes}:null};
  const [frame]=await retrieve([query],[shard],{centroids,codebooks,partitionsToSearch:1,scorer:{neighbors:200}});
  assert.equal(OBSERVED_STAGE1_HITS,1001);assert.equal(frame.hits.length,1001);assert.equal(frame.minimum,0);assert.equal(frame.nearestHit,1);
  assert.equal(frame.kth,frame.hits[200].distance);assert.ok(frame.kth<frame.hits.at(-1).distance);
});
test('captured density d0 equals regenerated LUT quantization floor within measured tolerance',async t=>{
  let config,oracle,capture;
  try{config=await parseConfig(new Blob([await readFile(new URL('../../downloads/extracted/res/raw/v3_config_tah',import.meta.url))]));oracle=JSON.parse(await readFile(new URL('../../artifacts/audit-opus/capture_scorer/retrieval_oracle.json',import.meta.url),'utf8'));capture=JSON.parse(await readFile(new URL('../../artifacts/audit-opus/capture_part/cumbia12_hq_27.json',import.meta.url),'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional native captures absent');return;}
  const part=capture.partition[0];
  for(let i=0;i<part.leaves.length;i++){const query=Float32Array.from(part.q.slice(i*96,i*96+96));assert.ok(Math.abs(quantizationFloor(asymmetricDistances(query,config.codebooks))-oracle.cumbia12_hq_27.per_frame[i].d0)<=1e-7);}
});
test('two-pass reranking limits tracks, uses only hit offsets and does not reuse searched unretained codes',async()=>{
  const fetched=[],decoded=[],shard={name:'fake',timeAt:async(ref,leaf,row)=>{decoded.push(ref);return row;},route:async()=>Uint16Array.of(0,1,0,1,0),codeAt:async(ref,time)=>{fetched.push({ref,time});return new Uint8Array(12);}};
  const lookup=new Float32Array(3072).fill(.05),hit=(ref,row,distance)=>({shard,ref,row,leaf:1,distance});
  const frames=[{lookup,selected:new Set([1]),hits:[hit(0,1,.1),hit(1,0,3)]},{lookup,selected:new Set([0,1]),hits:[hit(0,3,.2),hit(1,1,3.1)]}];
  const result=await rerankCandidates(frames,{candidatesToRerank:1,scorer:{distanceScale:1}},{weights:[1,1],metrics:[2,2],bias:0});
  assert.equal(result.pass1ScorerCalls,2);assert.equal(result.selectedTracks,1);assert.equal(result.pass2ScorerCalls,2);
  assert.deepEqual(result.candidates.map(row=>row.offset),[1,2]);assert.equal(result.candidates[0].distances[1],Infinity);
  assert.ok(Math.abs(result.candidates[1].distances[0]-.6)<1e-6);assert.deepEqual(fetched,[{ref:0,time:2}]);assert.ok(decoded.every(ref=>ref===0));
});
test('two-pass fallback leaves out-of-bounds alignment frames infinite',async()=>{
  const shard={name:'bounds',timeAt:async()=>0,route:async()=>Uint16Array.of(3),codeAt:async()=>{throw new Error('Out-of-bounds fetch');}},lookup=new Float32Array(3072);
  const result=await rerankCandidates([{lookup,selected:new Set(),hits:[]},{lookup,selected:new Set([3]),hits:[{shard,ref:0,row:0,leaf:3,distance:.2}]}],{candidatesToRerank:1,scorer:{distanceScale:1}},{weights:[1,1],metrics:[2,2],bias:0});
  assert.equal(result.candidates[0].offset,-1);assert.equal(result.candidates[0].distances[0],Infinity);assert.equal(result.evaluatedDistances,0);
});
test('optional native two-pass fixtures match calls, selected offsets and finite vectors',async t=>{
  const root=new URL('../../',import.meta.url);
  try{
    for(const tag of ['cumbia12_hq_27','cumbia12_hq_1','cumbia5_hq_27','cumbia12_hq_28core','tekit12_hq_27']){
      const capture=JSON.parse(await readFile(new URL(`artifacts/audit-opus/capture_score/${tag}.json`,root),'utf8'));await access(new URL(`artifacts/audit-opus/capture_score/${tag}_policy_check.json`,root));
      for(const name of capture.shards)await access(new URL(/^v3_US/.test(name)?`data/shards/${name}`:'NowPlaying/overlay/src/main/assets/matcher_tah.leveldb',root));
    }
    await access(new URL('downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',root));await access(new URL('downloads/extracted/res/raw/v3_config_tah',root));await access(new URL('artifacts/audit-opus/capture_score/p2.json',root));
  }catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional proprietary corpus/native captures absent');return;}
  await promisify(execFile)(process.execPath,['wasm/tools/validate-policy.mjs','--no-write'],{cwd:root,timeout:120000});
});
