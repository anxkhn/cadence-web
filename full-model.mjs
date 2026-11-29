export async function fullModel(bytes,parameters){
  if(!(parameters instanceof Float32Array)||parameters.length!==887712||!parameters.every(Number.isFinite))throw new Error('Expected validated 887712-float native parameter payload');
  const {instance}=await WebAssembly.instantiate(bytes),e=instance.exports;
  if(!e.fingerprint_21504)throw new Error('Build the full model WASM first');
  const input=e.alloc_floats(21504),weights=e.alloc_floats(887712),out=e.alloc_floats(96);
  if(!input||!weights||!out)throw new Error('WASM allocation failed');
  new Float32Array(e.memory.buffer,weights,887712).set(parameters);
  let closed=false;
  return {
    infer(values){
      if(closed||!(values instanceof Float32Array)||values.length!==21504||!values.every(Number.isFinite))throw new Error('Expected finite model-domain input on an open model');
      new Float32Array(e.memory.buffer,input,21504).set(values);
      const code=e.fingerprint_21504(input,weights,out);
      if(code!==0)throw new Error(`Portable model rejected input, code ${code}`);
      return new Float32Array(e.memory.buffer,out,96).slice();
    },
    close(){if(!closed){e.free_floats(input,21504);e.free_floats(weights,887712);e.free_floats(out,96);closed=true;}},
    get memoryBytes(){return e.memory.buffer.byteLength;}
  };
}
