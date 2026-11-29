import test from 'node:test';
import assert from 'node:assert/strict';
import {activeCorpus,publishActiveCorpus,matchesCorpusControls,removeCacheIndex} from '../active-corpus.mjs';
import {cachedShards} from '../cache.mjs';
import {fakeOpfs,fixtureRecord} from './opfs-fixture.mjs';
const us='US'+'a'.repeat(32),gb='GB'+'b'.repeat(32);

test('active index opens only the selected order and cannot ignore core/control changes',async t=>{
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core'),a=await fixtureRecord(fs,us),b=await fixtureRecord(fs,gb,2);
  const first=await publishActiveCorpus([core,a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  assert.equal(matchesCorpusControls(first,{mode:'download',country:'US',regionalCount:1,includeCore:false}),false);
  const next=await publishActiveCorpus([b],{mode:'download',country:'GB',release:'20261122-030037',regionalLimit:1});
  assert.deepEqual((await activeCorpus()).corpus.map(item=>item.name),[gb]);assert.equal(next.includeCore,false);
  assert.notEqual(first.identity,next.identity);assert.ok(fs.files.has(core.filename));assert.ok(fs.files.has(a.filename));
});
test('aborted publication and commit failure preserve the prior active pointer',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us),b=await fixtureRecord(fs,gb,2);
  await publishActiveCorpus([a],{mode:'import'});const original=fs.files.get('active-corpus.json'),controller=new AbortController();
  fs.setBeforeWrite(name=>{if(name==='active-corpus.json')controller.abort();});
  await assert.rejects(publishActiveCorpus([b],{mode:'import'},{signal:controller.signal}),{name:'AbortError'});
  assert.equal(fs.files.get('active-corpus.json'),original);fs.setBeforeWrite(null);fs.setFailClose(true);
  await assert.rejects(publishActiveCorpus([b],{mode:'import'}),/commit failure/);assert.equal(fs.files.get('active-corpus.json'),original);
  fs.setFailClose(false);
  await assert.rejects(publishActiveCorpus([b],{mode:'import',selectedNames:[gb,us]}),/full ordered selection/);assert.equal(fs.files.get('active-corpus.json'),original);
});
test('bad inactive entries do not block installation and bad active entries never form a subset',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us),b=await fixtureRecord(fs,gb,2);fs.files.set('bad.json','{');
  const inventory=await cachedShards();assert.equal(inventory.valid.length,2);assert.equal(inventory.errors.length,1);
  await publishActiveCorpus([a,b],{mode:'import'});fs.files.delete(b.filename);
  const active=await activeCorpus();assert.equal(active.complete,false);assert.deepEqual(active.corpus,[]);assert.ok(active.index);
  await removeCacheIndex('bad.json');assert.ok(fs.files.has(a.filename));
});
test('imported selection identities include order, hashes and generations, without claiming a country',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us),b=await fixtureRecord(fs,gb,2);
  const index=await publishActiveCorpus([a,b],{mode:'import'});assert.equal(index.country,null);assert.equal(index.release,null);
  assert.equal(matchesCorpusControls(index,{mode:'import',entries:[b,a]}),false);
  assert.notEqual(index.identity,(await publishActiveCorpus([b,a],{mode:'import'})).identity);
  await assert.rejects(removeCacheIndex('active-corpus.json'),/no longer damaged/);
});
