import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {activeCorpus,publishActiveCorpus} from '../active-corpus.mjs';
import {listDatasets,deleteDataset,deleteLibrary,activateDataset,summarizeDatasets,manifestCountries,fetchSameOriginModel} from '../datasets.mjs';
import {viewForHash,routeTransition,resultCard,addHistory,formatBytes,detectRegion,regionName,READY_HINT,readReadyHint,writeReadyHint,setupPresentation,relativeTime,confidencePercent,listenPrefixes,listenSchedule,leaderboard,leaderAccepts,bestMatch,listenOutcome,matchedSegment,identifiedIn,formatClock} from '../cadence-state.mjs';
import {planInstall,checkQuota} from '../datasets.mjs';
import {beginMutation,isMutating,onMutationChange} from '../mutation.mjs';
import {memoryCorpus} from '../cache.mjs';
import {staticVersion,stampWorker,buildStatic} from '../tools/build-static.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PUBLIC_ASSETS} from '../static-assets.mjs';
import {fakeOpfs,fixtureRecord} from './opfs-fixture.mjs';
const ru='RU'+'d'.repeat(32),us='US'+'a'.repeat(32),us2='US'+'c'.repeat(32),gb='GB'+'b'.repeat(32);

test('hash routing defaults to simple mode and only #debug opens debug',()=>{
  for(const hash of ['','#','#/','#/anything','#debugger'])assert.equal(viewForHash(hash),'simple',hash);
  for(const hash of ['#debug','#/debug','#DEBUG','#debug/'])assert.equal(viewForHash(hash),'debug',hash);
});
test('result card shows offline metadata only and never raw JSON',()=>{
  assert.equal(resultCard({status:'NO_MATCH'}),null);
  const card=resultCard({status:'MATCH',threshold:15,best:{score:40,metadata:{title:'Song',artist:'Band',album:'LP',year:1999,googleId:'x'}}});
  assert.deepEqual(card,{kind:'match',label:'98% confidence',title:'Song',artist:'Band',album:'LP · 1999',identified:'',segment:'',confidence:98,score:40,link:'https://music.youtube.com/search?q=Song%20Band'});
  const sparse=resultCard({status:'MATCH',threshold:15,best:{score:16,metadata:{}}});
  assert.equal(sparse.album,'');assert.equal(sparse.link,null);assert.equal(sparse.confidence,78);
  let list=addHistory([],card,1);list=addHistory(list,card,2);assert.equal(list.length,1);assert.equal(list[0].at,2);
  assert.equal(formatBytes(1536*1024),'1.5 MB');
});
test('manifest countries are unique and sorted',()=>{
  assert.deepEqual(manifestCountries({packs:[{name:'core'},{name:us},{name:gb},{name:us2},{name:'bad'}]}),[{country:'GB',shards:1},{country:'US',shards:2}]);
  assert.throws(()=>manifestCountries({}),/Invalid manifest/);
});
test('datasets group by region and release with active status',async t=>{
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core'),a=await fixtureRecord(fs,us,2),b=await fixtureRecord(fs,us2,3),c=await fixtureRecord(fs,gb,4);
  await publishActiveCorpus([core,a,b],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:27});
  const {datasets}=await listDatasets();
  assert.deepEqual(datasets.map(group=>[group.key,group.files,group.bytes,group.active]),[['GB/20261122-030037',1,48,false],['US/20261122-030037',2,96,true],['core/import',1,48,true]]);
  assert.deepEqual(summarizeDatasets([{record:c,storage:'memory'}],null),[]);
});
test('deleting a dataset refuses the active one and removes index before data',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us),b=await fixtureRecord(fs,gb,2);
  await publishActiveCorpus([a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  await assert.rejects(deleteDataset('US/20261122-030037'),/Switch to another dataset/);
  await assert.rejects(deleteDataset('../x'),/Choose a dataset/);
  const order=[],remove=fs.files.delete.bind(fs.files);fs.files.delete=name=>{order.push(name);return remove(name);};
  assert.deepEqual(await deleteDataset('GB/20261122-030037'),{deleted:'GB/20261122-030037',files:1,bytes:48});
  assert.deepEqual(order,[`${gb}-${b.sha256}.json`,b.filename]);
  const state=await activeCorpus();assert.equal(state.complete,true);assert.ok(fs.files.has(a.filename));
});
test('switching the active dataset publishes atomically, then delete-all clears the pointer',async t=>{
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core'),a=await fixtureRecord(fs,us,2),b=await fixtureRecord(fs,gb,3);
  await publishActiveCorpus([core,b],{mode:'download',country:'GB',release:'20261122-030037',regionalLimit:1});
  await publishActiveCorpus([core,a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  const index=await activateDataset('GB/20261122-030037');
  assert.equal(index.country,'GB');assert.deepEqual(index.entries.map(entry=>entry.name),['core',gb]);
  await deleteDataset('US/20261122-030037');
  await deleteDataset('GB/20261122-030037',{allowActive:true});
  assert.equal(fs.files.has('active-corpus.json'),false);assert.equal((await activeCorpus()).index,null);
  assert.ok(fs.files.has(core.filename));
});
test('same-origin model lookup returns null on 404 without throwing',async t=>{
  const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});
  const requested=[];globalThis.fetch=async url=>{requested.push(String(url));return new Response('missing',{status:404});};
  assert.equal(await fetchSameOriginModel({base:'https://cadence.test/app/'}),null);
  assert.deepEqual(requested,['https://cadence.test/app/model/libsense_nnfp_v3.so']);
  globalThis.fetch=async()=>{throw new TypeError('offline');};
  assert.equal(await fetchSameOriginModel({base:'https://cadence.test/'}),null);
});
test('service worker removes old caches and serves the shell for offline navigations',async()=>{
  const listeners={},deleted=[],cache={match:async request=>request==='./index.html'?'shell':null,addAll:async()=>{}};
  const self={location:new URL('https://cadence.test/app/sw.js'),addEventListener:(type,handler)=>listeners[type]=handler,skipWaiting(){},clients:{claim:async()=>{}}};
  runInNewContext(await readFile(new URL('../sw.js',import.meta.url),'utf8'),{self,URL,caches:{open:async()=>cache,keys:async()=>['vector-music-static-app-v12-capture-deadline','cadence-static-v13','other-app'],delete:async key=>deleted.push(key)},fetch:async()=>{throw new TypeError('offline');}});
  let pending;listeners.activate({waitUntil:promise=>pending=promise});await pending;
  assert.deepEqual(deleted,['vector-music-static-app-v12-capture-deadline']);
  for(const path of ['/app/','/app/index.html']){let response;listeners.fetch({request:{url:`https://cadence.test${path}`,method:'GET',mode:'navigate'},respondWith:value=>response=value});assert.equal(await response,'shell',path);}
  for(const path of ['/app/nested/route','/app/model/v3_config_tah']){let response;listeners.fetch({request:{url:`https://cadence.test${path}`,method:'GET',mode:'navigate'},respondWith:value=>response=value});assert.equal(response,undefined,path);}
  for(const asset of ['./manifest.webmanifest','./icon.svg','./cadence.mjs','./cadence-state.mjs','./datasets.mjs','./mutation.mjs'])assert.ok(PUBLIC_ASSETS.includes(asset),asset);
});

test('deletion classifies against the persisted pointer, not a session-only selection',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us),r=await fixtureRecord(fs,ru,5);
  await publishActiveCorpus([a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  const saved=fs.files.get('active-corpus.json');
  memoryCorpus.set(r.filename,new File([fs.files.get(r.filename)],r.filename));t.after(()=>memoryCorpus.delete(r.filename));
  await publishActiveCorpus([r],{mode:'download',country:'RU',release:'20261122-030037',regionalLimit:1},{persistent:false});
  assert.deepEqual((await activeCorpus()).corpus.map(item=>item.name),[ru]);
  const {datasets}=await listDatasets();assert.equal(datasets.find(group=>group.region==='US').active,true);
  await assert.rejects(deleteDataset('US/20261122-030037'),/Switch to another dataset/);
  assert.equal(fs.files.get('active-corpus.json'),saved);assert.ok(fs.files.has(a.filename));
  fs.files.set('active-corpus.json','{broken');
  await assert.rejects(deleteDataset('RU/20261122-030037'),/unreadable/);assert.ok(fs.files.has(r.filename));
});
test('only recorded complete installs are switchable and duplicate shard hashes stay out of the selection',async t=>{
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core'),a=await fixtureRecord(fs,us,2),dup=await fixtureRecord(fs,us,3),b=await fixtureRecord(fs,gb,4);
  await publishActiveCorpus([core,a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  let {datasets}=await listDatasets();
  const usGroup=datasets.find(group=>group.region==='US'),gbGroup=datasets.find(group=>group.region==='GB');
  assert.equal(usGroup.files,2);assert.equal(usGroup.complete,true);assert.equal(gbGroup.complete,false);assert.equal(gbGroup.install,null);
  await assert.rejects(activateDataset('GB/20261122-030037'),/completely installed/);
  await publishActiveCorpus([b],{mode:'download',country:'GB',release:'20261122-030037',regionalLimit:1});
  const index=await activateDataset('US/20261122-030037');assert.deepEqual(index.entries.map(entry=>entry.sha256),[core.sha256,a.sha256]);
  assert.notEqual(dup.sha256,a.sha256);
  fs.files.delete(a.filename);({datasets}=await listDatasets());
  assert.equal(datasets.find(group=>group.region==='US').install,null);
});
test('quota is checked against missing bytes after cached shards are reused',async t=>{
  const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async()=>new Response(JSON.stringify({bucket:'music-iq-db',name:'static/tree_core_shard',size:'48',crc32c:'AAAAAA==',generation:'100'}),{status:200});
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core');core.provenance.crc32c='AAAAAA==';
  const cached={record:core,file:new File([fs.files.get(core.filename)],'core'),storage:'opfs'};
  const packs=[{name:'core',size:48,object:'static/tree_core_shard'},{name:us,size:1000,object:`updatable_db_v3/20261122-030037/${us}`}];
  const {plan,writeBytes,downloadBytes,largest}=await planInstall(packs,[cached],true);
  assert.equal(plan[0].reuse.item,cached);assert.equal(plan[1].reuse,null);assert.equal(writeBytes,1000);assert.equal(downloadBytes,1000);assert.equal(largest,1000);
  navigator.storage.estimate=async()=>({quota:3000,usage:900});await checkQuota(writeBytes,largest);
  navigator.storage.estimate=async()=>({quota:2500,usage:900});await assert.rejects(checkQuota(writeBytes,largest),/Not enough storage/);
});
test('route changes abort only the outgoing view and focus only after the first route',()=>{
  assert.deepEqual(routeTransition(null,'simple'),{changed:true,abortSimple:false,abortDebug:false,focus:false});
  assert.deepEqual(routeTransition('simple','debug'),{changed:true,abortSimple:true,abortDebug:false,focus:true});
  assert.deepEqual(routeTransition('debug','simple'),{changed:true,abortSimple:false,abortDebug:true,focus:true});
  assert.equal(routeTransition('debug','debug').abortDebug,false);
});
test('corpus mutations are counted across views and settle once',()=>{
  const seen=[],off=onMutationChange(value=>seen.push(value));
  const first=beginMutation(),second=beginMutation();assert.equal(isMutating(),true);
  first();first();assert.equal(isMutating(),true);second();assert.equal(isMutating(),false);off();
  assert.deepEqual(seen,[true,true,true,false]);
});
test('direct YouTube Music link uses a valid offline id1',()=>{
  const card=resultCard({status:'MATCH',threshold:15,best:{score:20,metadata:{title:'A',artist:'B',id1:'dQw4w9WgXcQ'}}});
  assert.equal(card.link,'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(resultCard({status:'MATCH',threshold:15,best:{score:20,metadata:{title:'A',artist:'B',id1:'/m/0abc'}}}).link,'https://music.youtube.com/search?q=A%20B');
});
test('an HTML fallback page is treated as an absent model file',async t=>{
  const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async()=>new Response('<!doctype html>',{status:200,headers:{'content-type':'text/html; charset=utf-8'}});
  assert.equal(await fetchSameOriginModel({base:'https://cadence.test/'}),null);
});
test('build stamps the worker cache with a content hash of shipped assets',async t=>{
  const a=new Map([['./app.mjs',Buffer.from('a')],['./sw.js',Buffer.from('x')]]),b=new Map([['./app.mjs',Buffer.from('b')],['./sw.js',Buffer.from('x')]]);
  assert.notEqual(staticVersion(a),staticVersion(b));assert.equal(staticVersion(a),staticVersion(new Map([...a,['./sw.js',Buffer.from('y')]])));
  assert.match(stampWorker("x\nconst CACHE='dev';\ny",'cadence-static-0123'),/const CACHE='cadence-static-0123';/);
  const directory=await mkdtemp(join(tmpdir(),'cadence-build-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const {version}=await buildStatic(directory),worker=await readFile(join(directory,'sw.js'),'utf8');
  assert.match(version,/^cadence-static-[0-9a-f]{16}$/);assert.ok(worker.includes(`const CACHE='${version}';`));
});
test('detectRegion maps timezone first, then locale, falling back to US',()=>{
  assert.equal(detectRegion({timeZone:'Asia/Kolkata',languages:['en-US']}),'IN');
  assert.equal(detectRegion({timeZone:'Asia/Calcutta',languages:['en-US']}),'IN');
  assert.equal(detectRegion({timeZone:'Europe/London',languages:['en-US']}),'GB');
  assert.equal(detectRegion({timeZone:'Australia/Sydney',languages:['en-US']}),'AU');
  assert.equal(detectRegion({timeZone:'America/Argentina/Buenos_Aires',languages:['es']}),'AR');
  assert.equal(detectRegion({timeZone:'UTC',languages:['ja-JP']}),'JP');
  assert.equal(detectRegion({timeZone:'UTC',languages:['en']}),'US');
  assert.equal(detectRegion({timeZone:'Asia/Kolkata',languages:['en-IN'],supported:['US','GB']}),'US');
  assert.equal(regionName('IN'),'India');assert.equal(regionName('US'),'United States');
});

test('a ready hint and silent checks never flash the setup card',()=>{
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  assert.equal(readReadyHint(storage),false);
  writeReadyHint(storage,true);assert.equal(store.get(READY_HINT),'1');assert.equal(readReadyHint(storage),true);
  for(const hint of [true,false]){
    assert.equal(setupPresentation('checking',hint).showCard,false);
    assert.equal(setupPresentation('ready',hint).showCard,false);
    assert.equal(setupPresentation('ready',hint).micLocked,false);
  }
  assert.equal(setupPresentation('checking',true).status,'Tap to identify music offline');
  assert.equal(setupPresentation('checking',false).status,'Getting ready');
  for(const phase of ['download-model','pick-model','download-library','error'])assert.equal(setupPresentation(phase,true).showCard,true,phase);
  writeReadyHint(storage,false);assert.equal(readReadyHint(storage),false);
  assert.equal(readReadyHint({getItem(){throw new Error('blocked');}}),false);
  assert.equal(relativeTime(0,10000),'Just now');assert.equal(relativeTime(0,5*60000),'5 min ago');
});

test('confidence is a clamped percent of how far the score cleared the threshold',()=>{
  assert.equal(confidencePercent(15,15),75);assert.equal(confidencePercent(30,15),94);assert.equal(confidencePercent(1000,15),99);
  assert.equal(confidencePercent(0,15),0);assert.equal(confidencePercent(NaN,15),0);assert.ok(confidencePercent(16,15)>confidencePercent(15,15));
});
test('deleting the active library switches to another complete install first',async t=>{
  const fs=fakeOpfs(t),core=await fixtureRecord(fs,'core'),a=await fixtureRecord(fs,us,2),b=await fixtureRecord(fs,gb,3);
  await publishActiveCorpus([core,b],{mode:'download',country:'GB',release:'20261122-030037',regionalLimit:1});
  await publishActiveCorpus([core,a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  const result=await deleteLibrary('US/20261122-030037');
  assert.equal(result.switched,'GB/20261122-030037');assert.equal(result.deleted,'US/20261122-030037');
  const state=await activeCorpus();assert.equal(state.complete,true);assert.equal(state.index.country,'GB');
  assert.equal(fs.files.has(a.filename),false);assert.ok(fs.files.has(b.filename));
});
test('deleting the only active library clears the pointer so setup runs again',async t=>{
  const fs=fakeOpfs(t),a=await fixtureRecord(fs,us);
  await publishActiveCorpus([a],{mode:'download',country:'US',release:'20261122-030037',regionalLimit:1});
  const result=await deleteLibrary('US/20261122-030037');
  assert.equal(result.switched,null);assert.equal(fs.files.has('active-corpus.json'),false);assert.equal((await activeCorpus()).index,null);
  assert.equal(fs.files.has(a.filename),false);
  await assert.rejects(deleteLibrary('US/20261122-030037'),/no longer installed/);
});
const cand=(id,score,offset=0)=>({score,offset,shard:'s',referenceIndex:id,metadata:{title:`T${id}`,artist:`A${id}`}});
const probe=(...candidates)=>({status:'NO_MATCH',candidates});
test('listening checks at 5 s, then every second to 12 s, gated on every probe',async()=>{
  assert.deepEqual(listenSchedule(),[5,6,7,8,9,10,11,12]);assert.deepEqual(listenSchedule(7),[5,6,7]);
  const calls=[],plan=listenPrefixes(async(pcm,options)=>{calls.push([options.seconds,options.mode,options.threshold]);return probe(cand(1,10));});
  assert.deepEqual(plan.prefixes,listenSchedule());
  for(const n of [5,6,7])await plan.onPrefix(new Int16Array(0),n);
  assert.deepEqual(calls,[[5,'cpu-gated',15],[6,'cpu-gated',15],[7,'cpu-gated',15]]);
});
test('weak guesses never stop listening; a strong clear leader does',async()=>{
  const scores={5:15,6:17,7:21},boards=[];
  const plan=listenPrefixes(async(pcm,{seconds})=>probe(cand(1,scores[seconds]??30),cand(2,8)),{onBoard:(board,info)=>boards.push([info.seconds,info.accepted,board[0].confidence])});
  assert.equal(await plan.onPrefix(null,5),false);assert.equal(await plan.onPrefix(null,6),false);assert.equal(plan.state.winner,null);
  assert.equal(await plan.onPrefix(null,7),true);
  assert.deepEqual(boards,[[5,false,75],[6,false,80],[7,true,86]]);
  assert.equal(plan.state.winner.status,'MATCH');assert.equal(plan.state.winner.best.referenceIndex,1);assert.equal(plan.state.winner.acceptedSeconds,7);
  assert.equal(leaderAccepts(leaderboard(probe(cand(1,25),cand(2,21)))),false,'margin under 5');
  assert.equal(leaderAccepts(leaderboard(probe(cand(1,25)))),true);assert.equal(leaderAccepts([]),false);
});
test('leaderboard dedupes tracks, ranks by score and shows up to eight',()=>{
  const board=leaderboard(probe(cand(1,12),cand(2,20),cand(1,18,40),...[3,4,5,6,7,8,9,10].map(i=>cand(i,10-i/10))));
  assert.equal(board.length,8);assert.deepEqual(board.slice(0,3).map(r=>r.id),['s/2','s/1','s/3']);assert.equal(board[1].offset,40);
  assert.equal(new Set(board.map(r=>r.id)).size,8);
  assert.equal(leaderboard(probe(cand(1,9))).length,1);
  const id1={...cand(5,30),metadata:{title:'X',artist:'Y',id1:'abcdefghijk'}};
  assert.equal(leaderboard(probe(id1,{...id1,shard:'core',score:22})).length,1);
});
test('a quiet gate result keeps the previous leaderboard',async()=>{
  const plan=listenPrefixes(async(pcm,{seconds})=>seconds<6?probe(cand(1,12)):{status:'NOT_MUSIC'});
  await plan.onPrefix(null,5);await plan.onPrefix(null,6);assert.equal(plan.state.board[0].id,'s/1');
});
test('matched segment and identification time',()=>{
  assert.equal(formatClock(65),'1:05');assert.equal(formatClock(3),'0:03');
  assert.equal(matchedSegment(62,3),'Matched 1:02-1:05 of the song');assert.equal(matchedSegment(-1,4),'Matched 0:00-0:04 of the song');assert.equal(matchedSegment(undefined,3),'');
  assert.equal(identifiedIn(5),'Identified in 5 s');assert.equal(identifiedIn(6),'');assert.equal(identifiedIn(12),'');assert.equal(identifiedIn(undefined),'');
  const card=resultCard({status:'MATCH',best:cand(1,30,62),threshold:15,acceptedSeconds:5,seconds:5});
  assert.equal(card.identified,'Identified in 5 s');assert.equal(card.segment,'Matched 1:02-1:07 of the song');
  assert.equal(resultCard({status:'MATCH',best:cand(1,30,10),threshold:15,acceptedSeconds:8,seconds:8}).identified,'');
});
test('engine accepts every whole-second prefix the 5-12 s schedule asks for',async()=>{
  const {recognizePcm}=await import('../recognize.mjs');
  for(const seconds of [5,6,7,8,9,10,11,12]){
    await assert.rejects(recognizePcm(new Int16Array(16000),{seconds,mode:'cpu-gated'}),new RegExp(`At least ${seconds} real audio seconds`));
  }
  await assert.rejects(recognizePcm(new Int16Array(16000),{seconds:13}),/Unsupported query duration/);
});
test('leaderboard shares keep runners-up visible instead of 0%',()=>{
  const c=(id,score)=>({score,offset:20,metadata:{id1:id,title:id,artist:'a'}});
  const rows=leaderboard({candidates:[c('a',30.4),c('b',8.8),c('c',-1.1),c('d',-4.7),c('e',-6.8)]});
  assert.ok(rows.every(r=>r.share>=1));assert.ok(rows[0].share>rows[1].share&&rows[1].share>rows[2].share);
  assert.ok(Math.abs(rows.reduce((s,r)=>s+r.share,0)-100)<=3);
});
test('a leader with 80% of the votes stops listening early',async()=>{
  const plan=listenPrefixes(async()=>probe(cand(1,18),cand(2,2)));
  assert.equal(plan.state.board.length,0);assert.equal(await plan.onPrefix(null,5),true);
  assert.ok(plan.state.board[0].share>=80);assert.ok(plan.state.board[0].confidence<85);assert.equal(plan.state.winner.acceptedSeconds,5);
  assert.equal(leaderAccepts(leaderboard(probe(cand(1,14),cand(2,2)))),false,"77% share");
  assert.equal(leaderAccepts(leaderboard(probe(cand(1,9)))),false,'a lone weak row is not a landslide');
  assert.equal(leaderAccepts(leaderboard(probe(cand(1,-1),cand(2,-30)))),false,'non-positive score');
});
test('at 12 s a leader with half the votes is the best match',async()=>{
  const blank=(score,...rivals)=>({status:'NO_MATCH',candidates:[{score,offset:30,metadata:{title:'Blank Space',artist:'Taylor Swift',id1:'e-ORhEE9VVg'}},...rivals.map((r,i)=>cand(i+2,r))]});
  const run=async(...rivals)=>{const plan=listenPrefixes(async()=>blank(12,...rivals));for(const n of plan.prefixes)await plan.onPrefix(null,n);return plan;};
  let plan=await run(6.2);assert.equal(plan.state.winner,null);assert.equal(plan.state.board[0].share,64);
  const card=resultCard(listenOutcome(plan.state));
  assert.equal(card.kind,'best');assert.equal(card.label,'Best match · 64%');assert.equal(card.title,'Blank Space');
  assert.equal(card.identified,'');assert.equal(card.segment,'Matched 0:30-0:42 of the song');
  plan=await run(9.12,9.12);assert.equal(plan.state.board[0].title,'Blank Space');assert.equal(plan.state.board[0].share,40);assert.equal(resultCard(listenOutcome(plan.state)).title,'Blank Space');
});
test('the top-ranked track is the best match even with a low share or score',()=>{
  for(const score of [0,-3]){const board=leaderboard(probe(cand(1,score)));assert.equal(bestMatch(board),true,String(score));assert.ok(listenOutcome({board,seconds:12}));}
  assert.equal(bestMatch(leaderboard(probe(cand(1,NaN)))),false);
  assert.equal(listenOutcome({board:[],seconds:12}),null);
});
