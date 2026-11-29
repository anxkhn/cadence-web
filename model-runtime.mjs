export async function modelRuntime(wasmBytes,library){
  if(library.size!==5074880)throw new Error('The shared portable model expects the pinned ARM64 NNFP v3 library');
  const {instance}=await WebAssembly.instantiate(wasmBytes),e=instance.exports;
  for(const name of ['memory','nnfp_alloc','nnfp_free','nnfp_load','nnfp_embed'])if(!e[name])throw new Error('Unexpected portable-model WASM ABI');
  const bytes=new Uint8Array(await library.arrayBuffer()),pointer=e.nnfp_alloc(bytes.length);
  if(!pointer)throw new Error('Portable model library allocation failed');
  new Uint8Array(e.memory.buffer,pointer,bytes.length).set(bytes);
  let code;
  try{code=e.nnfp_load(pointer,bytes.length);}finally{new Uint8Array(e.memory.buffer,pointer,bytes.length).fill(0);e.nnfp_free(pointer,bytes.length);}
  if(code!==0)throw new Error(`Pinned model library rejected, code ${code}`);
  const input=e.nnfp_alloc(86016),output=e.nnfp_alloc(384);
  if(!input||!output||input%4||output%4)throw new Error('Portable model allocation failed');
  let closed=false;
  return {
    infer(values){
      if(closed||!(values instanceof Float32Array)||values.length!==21504||!values.every(Number.isFinite))throw new Error('Expected finite model-domain input on an open model');
      const view=new DataView(e.memory.buffer,input,86016);values.forEach((value,i)=>view.setFloat32(i*4,value,true));
      const result=e.nnfp_embed(input,output);if(result!==0)throw new Error(`NNFP inference failed, code ${result}`);
      const outView=new DataView(e.memory.buffer,output,384);return Float32Array.from({length:96},(_,i)=>outView.getFloat32(i*4,true));
    },
    close(){if(!closed){new Uint8Array(e.memory.buffer,input,86016).fill(0);new Uint8Array(e.memory.buffer,output,384).fill(0);e.nnfp_free(input,86016);e.nnfp_free(output,384);closed=true;}},
    get memoryBytes(){return e.memory.buffer.byteLength;}
  };
}
