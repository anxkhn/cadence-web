import { shaders } from './kernels.mjs';

export const PINNED_SHA256 = 'cf1d6b369dca5e7ae055a6d8e2173986a7f0cc930b9b8d2fe323526f26278f7f';
export const BLOCKS = [
  [1,4,1,2,1,16,0x6eeac], [4,1,2,1,16,32,0x6f02c],
  [1,4,1,2,32,48,0x7112c], [4,1,2,1,48,64,0x772ac],
  [1,4,1,2,64,96,0x834ac], [4,1,2,1,96,128,0x9b7ac],
  [1,4,1,2,128,192,0xcbbac], [4,1,2,1,192,256,0x12c1ac],
  [1,4,1,1,256,192,0x1ec9ac], [4,1,1,1,192,128,0x2acfac],
];

export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
}

export function samePad(n,k,s) {
  const out=Math.ceil(n/s), total=Math.max(0,(out-1)*s+k-n);
  return [out,Math.floor(total/2)];
}

export async function decodeLibrary(bytes) {
  if (!(bytes instanceof ArrayBuffer)) throw new TypeError('Expected library ArrayBuffer');
  if (await sha256(bytes)!==PINNED_SHA256) throw new Error('Pinned library SHA-256 mismatch');
  const view=new DataView(bytes), values=new Float32Array(887712), blocks=[];
  let cursor=0;
  const read=(off,n) => {
    if (off+4*n>bytes.byteLength) throw new Error('Truncated library');
    const start=cursor;
    for(let i=0;i<n;i++) {
      const v=view.getFloat32(off+4*i,true);
      if(!Number.isFinite(v)) throw new Error('Nonfinite parameter');
      values[cursor++]=v;
    }
    return start;
  };
  for(const [kh,kw,sh,sw,ci,co,off] of BLOCKS) {
    const n=kh*kw*ci*co;
    blocks.push({kh,kw,sh,sw,ci,co,w:read(off,n),gamma:read(off+4*n,co),beta:read(off+4*(n+co),co)});
  }
  const head={w1:read(0x30d3ac,128*96*16),gamma:read(0x3cd3ac,1536),
    beta:read(0x3cebac,1536),w2:read(0x3d03ac,1536),bias:read(0x3d1bac,96)};
  if(cursor!==values.length) throw new Error('Parameter count mismatch');
  return {weights:values,blocks,head};
}

const limitNames=['maxBufferSize','maxStorageBufferBindingSize','maxStorageBuffersPerShaderStage',
  'maxComputeInvocationsPerWorkgroup','maxComputeWorkgroupSizeX','maxComputeWorkgroupStorageSize',
  'maxComputeWorkgroupsPerDimension'];
const limitsObject=limits => Object.fromEntries(limitNames.map(k=>[k,limits[k]]));

export class WebGPUModel {
  static async create(library, gpu=globalThis.navigator?.gpu) {
    if(!gpu) throw new Error('WebGPU unavailable in this browser/context');
    const start=performance.now();
    const adapter=await gpu.requestAdapter();
    if(!adapter) throw new Error('WebGPU unavailable: no adapter');
    const model=await decodeLibrary(library);
    const required={maxStorageBufferBindingSize:model.weights.byteLength,maxStorageBuffersPerShaderStage:4,
      maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxComputeWorkgroupStorageSize:1024};
    for(const [k,v] of Object.entries(required)) {
      if(adapter.limits[k]<v) throw new Error(`WebGPU unavailable: ${k} requires ${v}`);
    }
    const device=await adapter.requestDevice();
    const runner=new WebGPUModel(device,model);
    try {
      await runner.initialize();
      runner.info={adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture,
        device:adapter.info?.device,description:adapter.info?.description},
        adapterLimits:limitsObject(adapter.limits),deviceLimits:limitsObject(device.limits),
        features:[...device.features],initializationMs:performance.now()-start,
        gpuBufferBytes:runner.bufferBytes,bufferCount:runner.buffers.length};
      return runner;
    } catch(error) { runner.destroy(); throw error; }
  }

  constructor(device,model) {
    this.device=device; this.model=model; this.buffers=[]; this.bufferBytes=0; this.steps=[];
    this.busy=false; this.closed=false; this.failure=null;
    device.lost.then(info=>{this.failure=`WebGPU device lost: ${info.message}`;});
    device.addEventListener('uncapturederror',event=>{this.failure=event.error.message;});
  }

  buffer(size,usage,data) {
    const b=this.device.createBuffer({size,usage}); this.buffers.push(b); this.bufferBytes+=size;
    if(data) this.device.queue.writeBuffer(b,0,data);
    return b;
  }

  async initialize() {
    const d=this.device, U=GPUBufferUsage;
    d.pushErrorScope('validation');
    d.pushErrorScope('out-of-memory');
    try {
      this.weights=this.buffer(this.model.weights.byteLength,U.STORAGE|U.COPY_DST,this.model.weights);
      let h=42,w=512,max=42*512;
      for(const b of this.model.blocks) { h=Math.ceil(h/b.sh); w=Math.ceil(w/b.sw); max=Math.max(max,h*w*b.co); }
      this.a=this.buffer(max*4,U.STORAGE|U.COPY_SRC);
      this.b=this.buffer(max*4,U.STORAGE|U.COPY_DST);
      this.stats=this.buffer(16*8,U.STORAGE);
      this.readback=this.buffer(96*4,U.MAP_READ|U.COPY_DST);
      this.pipelines={};
      for(const [name,code] of Object.entries(shaders)) {
        const module=d.createShaderModule({code,label:`nnfp-${name}`});
        const compilation=await module.getCompilationInfo();
        const errors=compilation.messages.filter(m=>m.type==='error');
        if(errors.length) throw new Error(`${name}: ${errors.map(m=>m.message).join('; ')}`);
        this.pipelines[name]=await d.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      }
      this.buildSteps();
      await d.queue.onSubmittedWorkDone();
    } finally {
      const memoryError=await d.popErrorScope(),error=await d.popErrorScope();
      if(memoryError || error) throw new Error((memoryError||error).message);
    }
    if(this.failure) throw new Error(this.failure);
    // Only the uploaded GPU buffer is needed for subsequent inference.
    this.model.weights=null;
  }

  add(name,input,output,params,count) {
    const pipeline=this.pipelines[name];
    const uniform=this.buffer(64,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,new Uint32Array(params));
    const used={conv:[0,1,2,4],statistics:[0,3,4],normalize:[0,1,2,3,4],dense:[0,1,2,4],head:[0,1,2,4],l2:[0,2]};
    const resources=[input,this.weights,output,this.stats,uniform];
    const bind=this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:used[name].map(binding=>({binding,resource:{buffer:resources[binding]}}))});
    this.steps.push({pipeline,bind,count});
  }

  buildSteps() {
    const params=(n,c,g=16,w=0,gamma=0,beta=0,rest=[])=>[n,c,g,w,gamma,beta,...rest,...Array(10-rest.length).fill(0)];
    const norm=(n,c,g,gamma,beta)=>{
      const p=params(n,c,g,0,gamma,beta);
      this.add('statistics',this.b,this.a,p,g);
      this.add('normalize',this.b,this.a,p,Math.ceil(n/64));
    };
    norm(42*512,1,1,0,0);
    let h=42,w=512;
    for(const b of this.model.blocks) {
      const [oh,pt]=samePad(h,b.kh,b.sh),[ow,pl]=samePad(w,b.kw,b.sw),n=oh*ow*b.co;
      this.add('conv',this.a,this.b,params(n,b.co,b.ci,b.w,0,0,[h,w,oh,ow,b.kh,b.kw,b.sh,b.sw,pt,pl]),Math.ceil(n/64));
      norm(n,b.co,16,b.gamma,b.beta); h=oh;w=ow;
    }
    const head=this.model.head;
    this.add('dense',this.a,this.b,params(1536,1536,16,head.w1),24);
    norm(1536,1536,16,head.gamma,head.beta);
    this.add('head',this.a,this.b,params(96,96,16,head.w2,0,head.bias),2);
    this.add('l2',this.b,this.a,params(96,96),1);
  }

  async embed(input) {
    if(this.closed || this.failure) throw new Error(this.failure||'Model destroyed');
    if(this.busy) throw new Error('Concurrent inference unsupported; serialize calls');
    if(!(input instanceof Float32Array) || input.length!==42*512) throw new Error('Expected Float32Array[42*512]');
    let min=Infinity,max=-Infinity;
    for(const v of input) { if(!Number.isFinite(v)) throw new Error('Nonfinite input'); min=Math.min(min,v);max=Math.max(max,v); }
    if(min===max) throw new Error('Constant input has undefined standardization');
    this.busy=true;
    const start=performance.now();
    this.device.pushErrorScope('validation');
    try {
      this.device.queue.writeBuffer(this.b,0,input);
      const encoder=this.device.createCommandEncoder();
      const pass=encoder.beginComputePass();
      for(const s of this.steps) {pass.setPipeline(s.pipeline);pass.setBindGroup(0,s.bind);pass.dispatchWorkgroups(s.count);}
      pass.end(); encoder.copyBufferToBuffer(this.a,0,this.readback,0,96*4);
      this.device.queue.submit([encoder.finish()]);
      const submitMs=performance.now()-start;
      await this.readback.mapAsync(GPUMapMode.READ);
      const embedding=new Float32Array(this.readback.getMappedRange().slice(0));
      this.readback.unmap();
      if(this.failure) throw new Error(this.failure);
      if(!embedding.every(Number.isFinite)) throw new Error('Nonfinite GPU embedding');
      return {embedding,totalMs:performance.now()-start,submitMs};
    } finally {
      this.busy=false;
      const error=await this.device.popErrorScope(); if(error) throw new Error(error.message);
    }
  }

  destroy() {
    for(const b of this.buffers) b.destroy();
    this.device.destroy(); this.closed=true;
  }
}
