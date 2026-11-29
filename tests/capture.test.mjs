import test from 'node:test';
import assert from 'node:assert/strict';
import {captureAudio} from '../capture.mjs';
import {listenPrefixes} from '../cadence-state.mjs';
function globalValue(t,name,value){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,name,descriptor);else Reflect.deleteProperty(globalThis,name);});
}

test('capture requests consent immediately, cancels pending permission and stops late-granted tracks',async t=>{
  let resolvePermission,calls=0,stops=0;
  globalValue(t,'navigator',{mediaDevices:{getUserMedia(options){calls++;assert.equal(options.video,false);return new Promise(resolve=>resolvePermission=resolve);}}});
  const controller=new AbortController(),capture=captureAudio('microphone',{signal:controller.signal});
  assert.equal(calls,1);controller.abort();await assert.rejects(capture,{name:'AbortError'});
  resolvePermission({getTracks:()=>[{stop:()=>stops++}]});await Promise.resolve();assert.equal(stops,1);
});
test('capture rejects a share with no audio and stops all tracks',async t=>{
  let stopped=0,requested;
  globalValue(t,'navigator',{mediaDevices:{getDisplayMedia(options){requested=options;return Promise.resolve({getTracks:()=>[{stop:()=>stopped++}],getAudioTracks:()=>[]});}}});
  await assert.rejects(captureAudio('tab'),/No shared audio/);assert.equal(requested.video,true);assert.equal(stopped,1);
});
test('mock stream processes a complete 3-second prefix and releases tracks on early match',async t=>{
  let closed=0,stopped=0,disconnected=0,node,prefix;
  const track={stop:()=>stopped++,addEventListener(){}};
  const connection=()=>({connect(){},disconnect(){disconnected++;}});
  globalValue(t,'navigator',{mediaDevices:{getUserMedia:()=>Promise.resolve({getTracks:()=>[track],getAudioTracks:()=>[track]})}});
  globalValue(t,'MediaStream',class {constructor(tracks){this.tracks=tracks;}});
  globalValue(t,'AudioWorkletNode',class {constructor(){node=this;this.port={onmessage:null};}connect(){}disconnect(){disconnected++;}});
  globalValue(t,'AudioContext',class {
    sampleRate=16000;state='running';audioWorklet={addModule:async()=>{}};
    createMediaStreamSource(){return connection();}createGain(){return {...connection(),gain:{value:1}};}
    async resume(){queueMicrotask(()=>node.port.onmessage({data:{samples:new Float32Array(48000).fill(.25)}}));}
    async close(){closed++;this.state='closed';}
  });
  const result=await captureAudio('microphone',{seconds:5,prefixes:[3,5],onPrefix:async(pcm,seconds)=>{assert.equal(seconds,3);assert.equal(pcm.length,48000);assert.equal(pcm[0],8192);prefix=pcm;return true;}});
  assert.equal(result.earlyStop,true);assert.equal(stopped,1);assert.equal(closed,1);assert.ok(disconnected>=3);assert.ok(prefix.every(value=>value===0));assert.equal(result.stopReason,'early-match');
});
function deferred(){let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};}
function captureFixture(t,{moduleWait=false,resumeWait=false}={}){
  t.mock.timers.enable({apis:['setTimeout']});let now=0,node,stops=0,closes=0;
  const moduleEntered=deferred(),moduleReady=deferred(),resumed=deferred(),resumeReady=deferred();
  const track={readyState:'live',stop(){stops++;this.readyState='ended';},addEventListener(){},get label(){throw new Error('Do not collect track labels');},getSettings(){throw new Error('Do not collect device identifiers');}};
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]},connection=()=>({connect(){},disconnect(){}});
  globalValue(t,'performance',{now:()=>now});globalValue(t,'navigator',{mediaDevices:{getUserMedia:()=>Promise.resolve(stream)}});
  globalValue(t,'MediaStream',class {constructor(tracks){this.tracks=tracks;}});
  globalValue(t,'AudioWorkletNode',class {constructor(){node=this;this.port={onmessage:null};}connect(){}disconnect(){}});
  globalValue(t,'AudioContext',class {
    sampleRate=16000;state='running';audioWorklet={addModule:()=>{moduleEntered.resolve();return moduleWait?moduleReady.promise:Promise.resolve();}};
    createMediaStreamSource(){return connection();}createGain(){return {...connection(),gain:{value:1}};}
    resume(){resumed.resolve();return resumeWait?resumeReady.promise:Promise.resolve();}
    async close(){closes++;this.state='closed';}
  });
  return {moduleEntered,resumed,moduleReady,resumeReady,track,get stops(){return stops;},get closes(){return closes;},tick(ms){now+=ms;t.mock.timers.tick(ms);},emit(data){node.port.onmessage({data});}};
}
test('approved stream deadline is twelve seconds, including stalled worklet setup, not twenty',async t=>{
  const fixture=captureFixture(t,{moduleWait:true}),capture=captureAudio('microphone',{seconds:12,prefixes:[5,8,12]});
  await fixture.moduleEntered.promise;fixture.tick(11999);assert.equal(fixture.stops,0);
  fixture.tick(1);assert.equal(fixture.stops,1);assert.equal(fixture.closes,1);
  await assert.rejects(capture,error=>{assert.match(error.message,/deadline.*complete 5-second/);assert.equal(error.capture.streamActiveMs,12000);assert.equal(error.capture.capturedSamples,0);assert.equal(error.capture.stopReason,'deadline');return true;});
});
test('deadline interrupts a stalled AudioContext resume and closes its resources',async t=>{
  const fixture=captureFixture(t,{resumeWait:true}),capture=captureAudio('microphone',{seconds:5});
  await fixture.resumed.promise;fixture.tick(5000);await assert.rejects(capture,/deadline/);
  assert.equal(fixture.stops,1);assert.equal(fixture.closes,1);
});
test('sample limit stops tracks and closes context before pending prefix inference completes',async t=>{
  const fixture=captureFixture(t),started=deferred(),inference=deferred();let prefix;
  const capture=captureAudio('microphone',{seconds:5,onPrefix:async pcm=>{prefix=pcm;started.resolve();await inference.promise;return true;}});
  await fixture.resumed.promise;fixture.emit({samples:new Float32Array(80000).fill(.25)});await started.promise;
  fixture.emit({done:true});assert.equal(fixture.stops,1);assert.equal(fixture.closes,1);assert.equal(fixture.track.readyState,'ended');
  inference.resolve();const result=await capture;
  assert.equal(result.stopReason,'sample-limit');assert.equal(result.earlyStop,false);assert.equal(result.acceptedPrefix,5);assert.equal(result.capturedSamples,80000);assert.deepEqual(result.evaluatedPrefixes,[5]);assert.ok(prefix.every(value=>value===0));
  assert.equal(result.audioSaved,false);assert.equal(result.audioUploaded,false);assert.ok(!Object.values(result).some(value=>ArrayBuffer.isView(value)));
});
test('wall deadline stops the stream while inference runs and reports only complete real prefixes',async t=>{
  const fixture=captureFixture(t),started=deferred(),inference=deferred();
  const capture=captureAudio('microphone',{seconds:12,prefixes:[5,8,12],onPrefix:async()=>{started.resolve();await inference.promise;return false;}});
  await fixture.resumed.promise;fixture.emit({samples:new Float32Array(80000).fill(.25)});await started.promise;
  fixture.tick(12000);assert.equal(fixture.stops,1);assert.equal(fixture.closes,1);
  inference.resolve();const result=await capture;
  assert.equal(result.stopReason,'deadline');assert.equal(result.requestedSeconds,12);assert.equal(result.capturedSeconds,5);assert.equal(result.streamActiveMs,12000);assert.equal(result.deadlineOverrunMs,0);assert.deepEqual(result.evaluatedPrefixes,[5]);
});
test('inference that falls behind skips to the newest complete prefix',async t=>{
  const fixture=captureFixture(t),calls=[],first=deferred(),gate=deferred();
  const capture=captureAudio('microphone',{seconds:12,prefixes:[5,6,7,8,9],onPrefix:async(pcm,seconds)=>{calls.push([seconds,pcm.length]);if(seconds===5){first.resolve();await gate.promise;}return seconds===8;}});
  await fixture.resumed.promise;fixture.emit({samples:new Float32Array(80000)});await first.promise;
  fixture.emit({samples:new Float32Array(16000)});fixture.emit({samples:new Float32Array(32000)});gate.resolve();
  const result=await capture;
  assert.deepEqual(calls.map(c=>c[0]),[5,8]);assert.deepEqual(result.skippedPrefixes,[6,7]);assert.equal(result.acceptedPrefix,8);assert.equal(result.stopReason,'early-match');
});
test('listening ignores weak early probes and stops on a strong clear leader',async t=>{
  const cand=score=>({score,offset:0,shard:'s',referenceIndex:1,metadata:{title:'A',artist:'B'}});
  const fixture=captureFixture(t),seen=[],scores={5:15,6:17};
  const plan=listenPrefixes(async(pcm,options)=>{seen.push(options.seconds);return {status:'NO_MATCH',candidates:[cand(scores[options.seconds]??30)]};},{seconds:12});
  const capture=captureAudio('microphone',{seconds:12,prefixes:plan.prefixes,onPrefix:plan.onPrefix});
  await fixture.resumed.promise;
  for(let i=0;i<4&&!plan.state.winner;i++){fixture.emit({samples:new Float32Array(i?16000:80000)});await new Promise(r=>setImmediate(r));}
  const result=await capture;
  assert.deepEqual(seen,[5,6,7]);assert.equal(result.acceptedPrefix,7);assert.equal(result.stopReason,'early-match');
});
