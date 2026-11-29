import {modelRuntime} from './model-runtime.mjs';

export async function modelBackend(wasm,library,{backend='auto',onBackend=()=>{},createCpu=modelRuntime,createGpu=async file=>{
  const {WebGPUModel}=await import('./gpu/model.mjs');
  return WebGPUModel.create(await file.arrayBuffer());
}}={}){
  if(!['auto','cpu','gpu'].includes(backend))throw new Error('Unknown model backend');
  const cpu=await createCpu(wasm,library);let gpu=null,checked=false;
  const report=(active,reason)=>onBackend({requested:backend,active,reason,cpuFallbackReady:true});
  if(backend!=='cpu'){
    try{gpu=await createGpu(library);report('WebGPU','Awaiting first-input comparison with CPU WASM');}
    catch(error){report('CPU WASM',`WebGPU unavailable: ${error.message}`);}
  }else report('CPU WASM','Selected locally');
  return {
    async infer(input){
      if(gpu){
        try{
          const {embedding}=await gpu.embed(input);
          if(!(embedding instanceof Float32Array)||embedding.length!==96||!embedding.every(Number.isFinite))throw new Error('Invalid GPU embedding shape or values');
          if(!checked){
            const expected=cpu.infer(input);let error=0;
            for(let i=0;i<96;i++)error=Math.max(error,Math.abs(expected[i]-embedding[i]));
            expected.fill(0);
            if(error>4e-5)throw new Error(`CPU comparison failed, maximum error ${error}`);
            checked=true;report('WebGPU',`First-input CPU check passed, maximum error ${error}`);
          }
          return embedding;
        }catch(error){gpu.destroy();gpu=null;report('CPU WASM',`WebGPU failed: ${error.message}`);}
      }
      return cpu.infer(input);
    },
    close(){gpu?.destroy();cpu.close();},
  };
}
