import {pcmWav,resampler,modelInputs} from './audio-front.mjs';
import {modelBackend} from './model-backend.mjs';
import {parseConfig} from './config.mjs';
import {postingCodebook} from './postings.mjs';
import {Shard,matchQueries,shardCaches} from './matcher.mjs';
import {detectorRuntime,runMusicGate} from './detector-runtime.mjs';
export async function recognizeWav(wav,options){
  const pcm=pcmWav(new Uint8Array(await wav.arrayBuffer()));
  try{return await recognizePcm(pcm,options);}finally{pcm.fill(0);}
}
export async function recognizePcm(pcm,{library,configFile,corpus,seconds=5,threshold=15,signal,onProgress=()=>{},assets={},backend='cpu',onBackend=()=>{},mode='experimental'}={}){
  if(!Number.isInteger(seconds)||seconds<2||seconds>12||!Number.isFinite(threshold))throw new Error('Unsupported query duration or threshold');
  if(!['experimental','cpu-gated'].includes(mode))throw new Error('Choose an explicit recognition mode');
  if(mode==='cpu-gated'&&seconds<5)throw new Error('CPU-gated mode requires at least five real seconds. No padding or automatic ungated fallback is used.');
  if(!(pcm instanceof Int16Array)||pcm.length>960000)throw new Error('Expected bounded 16 kHz PCM');
  let model=null,detector=null,clip=null,samples=null,gate={enabled:false};const queries=[],inputs=[];
  try{
  if(pcm.length<seconds*16000)throw new Error(`At least ${seconds} real audio seconds are required. No zero padding is used.`);
  clip=pcm.slice(0,seconds*16000);
   if(mode==='experimental'&&clip.every(value=>value===0)){clip.fill(0);onBackend({requested:backend,active:'Not run',reason:'Silent PCM, no model inference',cpuFallbackReady:false});return {status:'SILENCE',seconds,mode,gate,embeddingCount:0,originalMusicGateEnabled:false,zeroPadding:false};}
   const start=performance.now(),wasm=assets.model||await(await fetch('./nnfp.wasm')).arrayBuffer();
   const convert=await resampler(assets.resample||await(await fetch('./resample.wasm')).arrayBuffer());samples=convert(clip,true);
   if(mode==='cpu-gated'){
     detector=await detectorRuntime(wasm,library);gate=await runMusicGate(samples,detector,{signal,onProgress});detector.close();detector=null;
     if(!gate.passed){onBackend({requested:backend,active:'Not run',reason:'CPU music gate rejected this audio',cpuFallbackReady:false});return {status:'NOT_MUSIC',seconds,mode,gate,embeddingCount:0,originalMusicGateEnabled:true,zeroPadding:false,processingMs:performance.now()-start};}
   }
   const config=await parseConfig(configFile),book=await postingCodebook(library);
   const caches=shardCaches(),shards=corpus.map(item=>new Shard(item.file,item.name,book,caches));
  if(!shards.length)throw new Error('Import or download at least one compatible corpus shard');
   let referenceSpan=0;for(const shard of shards){signal?.throwIfAborted();referenceSpan+=await shard.table.referenceSpan();}
   const population=Math.fround(Math.fround(referenceSpan)*Math.fround(0.77596563));
    model=await modelBackend(wasm,library,{backend,onBackend});
     inputs.push(...modelInputs(samples));samples.fill(0);samples=null;
    for(let i=0;i<inputs.length;i++){
      signal?.throwIfAborted();onProgress({stage:'NNFP',frame:i+1,frames:inputs.length});
       queries.push(await model.infer(inputs[i]));inputs[i].fill(0);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    const result=await matchQueries(queries,shards,config,population,{signal,onProgress:event=>onProgress({stage:'matching',...event})});
    const best=result.candidates[0];
      return {status:best&&best.score>=threshold?'MATCH':'NO_MATCH',best:best&&best.score>=threshold?best:null,seconds,mode,gate,embeddingCount:queries.length,threshold,thresholdIsLocal:true,originalMusicGateEnabled:gate.enabled,zeroPadding:false,referenceSpan,populationEstimatorDifferentialVerified:true,processingMs:performance.now()-start,...result};
   }finally{model?.close();detector?.close();samples?.fill(0);clip?.fill(0);for(const input of inputs)input.fill(0);for(const query of queries)query.fill(0);}
}
