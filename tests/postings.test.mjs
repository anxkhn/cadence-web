import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {referenceRoute,postingCodebook,decodePostings} from '../postings.mjs';
import {SSTable} from '../sstable.mjs';
import {fields} from '../proto.mjs';
test('reference packing uses four low bytes plus shared high bits',()=>{
  assert.deepEqual([...referenceRoute(Uint8Array.of(1,255,231,255,244))],[1,511,999]);
  assert.throws(()=>referenceRoute(Uint8Array.of(0)),/five-byte/);
  assert.throws(()=>referenceRoute(Uint8Array.of(255,1,1,1,3)),/interior/);
});
test('actual leaf posting rows match AH count and sorted reference range',async t=>{
  let library,shard;
  try{library=await readFile(new URL('../../downloads/extracted/lib/arm64-v8a/libsense_nnfp_v3.so',import.meta.url));shard=await readFile(new URL('../../data/shards/v3_US0b8898e9bbb74fb3fee84e586c0219a4.leveldb',import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional pinned artifacts absent');return;}
  const book=await postingCodebook(new Blob([library]));
  for await(const{key,value}of new SSTable(new Blob([shard])).scan())if(key[0]===84&&key[1]===0&&key[2]===0&&key[3]===0){
    const f=[...fields(value)],codes=f.find(x=>x.number===1).value,packed=f.find(x=>x.number===3).value;
    const refs=decodePostings(packed,book,codes.length/12);
    assert.equal(refs.length,773);assert.ok(refs.every((n,i)=>n<2697&&(!i||n>=refs[i-1])));
    assert.throws(()=>decodePostings(packed.subarray(0,packed.length-4),book,773));
    return;
  }
  assert.fail('Expected leaf 0 missing');
});
