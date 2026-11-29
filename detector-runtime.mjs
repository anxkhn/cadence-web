import {detectorInput} from './audio-front.mjs';

export async function detectorRuntime(wasm,library){
  const {instance}=await WebAssembly.instantiate(wasm),e=instance.exports;
  for(const name of ['memory','nnfp_alloc','nnfp_free','nnfp_music_detector_load','nnfp_music_detector_eval','nnfp_music_gate_window_count','nnfp_music_gate_window_offset','nnfp_music_gate_should_stop','nnfp_music_gate_pass','nnfp_music_gate_stop_threshold'])if(!e[name])throw new Error(`Shared detector/schedule ABI missing ${name}. Copy the current portable model first.`);
  if(library.size!==5074880)throw new Error('Pinned ARM64 detector library required');
  const bytes=new Uint8Array(await library.arrayBuffer()),pointer=e.nnfp_alloc(bytes.length);if(!pointer)throw new Error('Detector library allocation failed');
  new Uint8Array(e.memory.buffer,pointer,bytes.length).set(bytes);let code;
  try{code=e.nnfp_music_detector_load(pointer,bytes.length);}finally{new Uint8Array(e.memory.buffer,pointer,bytes.length).fill(0);e.nnfp_free(pointer,bytes.length);bytes.fill(0);}
  if(code!==0)throw new Error(`Pinned detector library rejected, code ${code}`);
  const input=e.nnfp_alloc(219992),output=e.nnfp_alloc(4),stopAbove=e.nnfp_music_gate_stop_threshold();
  if(!input||!output||input%4||output%4||!Number.isFinite(stopAbove))throw new Error('Detector allocation or stop threshold failed');
  let closed=false;
  return {
    stopAbove,
    windowCount:n=>e.nnfp_music_gate_window_count(n),windowOffset:i=>e.nnfp_music_gate_window_offset(i),
    shouldStop:p=>e.nnfp_music_gate_should_stop(p)===1,passes:(p,threshold)=>e.nnfp_music_gate_pass(p,threshold)===1,
    eval(values){
      if(closed||values.length!==54998||!values.every(Number.isFinite))throw new Error('Expected finite detector magnitude input');
      const view=new DataView(e.memory.buffer,input,219992);values.forEach((value,i)=>view.setFloat32(i*4,value,true));
      const result=e.nnfp_music_detector_eval(input,output);if(result!==0)throw new Error(`Detector inference failed, code ${result}`);
      const probability=new DataView(e.memory.buffer,output,4).getFloat32(0,true);
      if(!Number.isFinite(probability)||probability<0||probability>1)throw new Error('Invalid detector probability');return probability;
    },
    close(){if(!closed){new Uint8Array(e.memory.buffer,input,219992).fill(0);new Uint8Array(e.memory.buffer,output,4).fill(0);e.nnfp_free(input,219992);e.nnfp_free(output,4);closed=true;}},
  };
}
export async function runMusicGate(samples,detector,{threshold=.2,signal,onProgress=()=>{}}={}){
  if(!(samples instanceof Float32Array)||samples.length>960000||!samples.every(Number.isFinite)||!Number.isFinite(threshold)||threshold<0||threshold>1)throw new Error('Invalid CPU gate input');
  const nominalWindows=detector.windowCount(samples.length);if(!nominalWindows)throw new Error('Compatible CPU gating requires at least five real seconds; no padding or ungated fallback is used');
  const probabilities=[];let maximum=-Infinity,earlyStopped=false;
  for(let i=0;i<nominalWindows;i++){
    signal?.throwIfAborted();onProgress({stage:'CPU music gate',frame:i+1,frames:nominalWindows});
    const input=detectorInput(samples,detector.windowOffset(i));let probability;
    try{probability=detector.eval(input);}finally{input.fill(0);}
    probabilities.push(probability);maximum=Math.max(maximum,probability);
    if(detector.shouldStop(probability)){earlyStopped=true;break;}
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  const boundaryNear=Math.abs(maximum-Math.fround(threshold))<=5e-6||probabilities.some(p=>Math.abs(p-detector.stopAbove)<=5e-6);
  return {enabled:true,backend:'CPU WASM',resampledSamples:samples.length,sampleRate:11025,windowSamples:55125,hopSamples:11025,nominalWindows,evaluatedWindows:probabilities.length,probabilities,maximum,threshold:Math.fround(threshold),stopAbove:detector.stopAbove,earlyStopped,passed:detector.passes(maximum,threshold),nearNumericalBoundary:boundaryNear,numericalDecisionCaveat:'Detector agreement is measured within 5e-6; probabilities near either threshold may change decisions or scheduling. CPU detector only, not DSP.'};
}
