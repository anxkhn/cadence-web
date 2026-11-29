import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchManifest,importShard,memoryCorpus,memoryRecords} from '../cache.mjs';

test('manifest trust boundary rejects alternate origins and tracks before fetching',async()=>{
  await assert.rejects(fetchManifest('https://evil.example/manifest.json'),/official/);
  await assert.rejects(fetchManifest('https://storage.googleapis.com/music-iq-db/updatable_db_v4/20261122-030037/manifest.json'),/official/);
});
test('shard import rejects path-like names and over-budget blobs',async()=>{
  await assert.rejects(importShard({name:'../USbad.leveldb',size:5}),/shard name/);
  await assert.rejects(importShard({name:'US'+'a'.repeat(32),size:65*1024*1024}),/64 MiB/);
});
test('actual sparse shard legitimately contains only 997 nonempty leaves',async t=>{
  t.after(()=>{memoryCorpus.clear();memoryRecords.clear();});
  const name='v3_USf6af5bea00d03d72fd18cc07b590cbcf.leveldb';
  let bytes;
  try{bytes=await readFile(new URL(`../../data/shards/${name}`,import.meta.url));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional sparse Google shard absent');return;}
  const file=new File([bytes],name);
  const result=await importShard(file);
  assert.equal(result.summary.leaves,997);
  assert.equal(result.summary.metadata,129);
  assert.equal(memoryCorpus.get(result.filename),file);
  assert.equal(memoryRecords.get(result.filename),result);
  await assert.rejects(importShard(file,false,{name:result.name,size:file.size+1}),/manifest/);
});
