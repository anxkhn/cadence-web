export async function modelStages(bytes){
  const {instance}=await WebAssembly.instantiate(bytes);
  if(instance.exports.abi_version()!==1||!instance.exports.first_conv)throw new Error('Build the current model-stage WASM module first');
  const {memory}=instance.exports;
  return (input,weights)=>{
    if(!(input instanceof Float32Array)||input.length!==21504||!(weights instanceof Float32Array)||weights.length!==64||!input.every(Number.isFinite)||!weights.every(Number.isFinite))throw new Error('Expected finite native model-domain input and exact 16x4 first-layer weights');
    const start=2*1024*1024,weight=start+86016,normalized=weight+256,patches=normalized+86016,convolution=patches+172032,stats=convolution+688128,end=stats+16;
    if(memory.buffer.byteLength<end)memory.grow(Math.ceil((end-memory.buffer.byteLength)/65536));
    new Float32Array(memory.buffer,start,21504).set(input);
    new Float32Array(memory.buffer,weight,64).set(weights);
    if(instance.exports.normalize_21504(start,normalized,stats)!==0||instance.exports.first_patches(normalized,patches)!==0||instance.exports.first_conv(patches,weight,convolution)!==0)throw new Error('Recovered WASM stage failed');
    return {
      normalized:new Float32Array(memory.buffer,normalized,21504).slice(),
      patches:new Float32Array(memory.buffer,patches,43008).slice(),
      firstConvolution:new Float32Array(memory.buffer,convolution,172032).slice(),
      stats:new Float32Array(memory.buffer,stats,4).slice(),
      recognizerReady:false
    };
  };
}
