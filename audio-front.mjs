export function pcmWav(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),text=(start,length)=>new TextDecoder().decode(bytes.subarray(start,start+length));
  if(bytes.length<12||text(0,4)!=='RIFF'||text(8,4)!=='WAVE')throw new Error('Expected PCM WAV');
  let format,data;
  for(let position=12;position+8<=bytes.length;){const length=view.getUint32(position+4,true),start=position+8,end=start+length;if(end>bytes.length)throw new Error('Truncated WAV');if(text(position,4)==='fmt ')format=bytes.subarray(start,end);if(text(position,4)==='data')data=bytes.subarray(start,end);position=end+(length&1);}
  if(!format||format.length<16||!data)throw new Error('WAV format/data missing');
  const fmt=new DataView(format.buffer,format.byteOffset,format.byteLength);
  if(fmt.getUint16(0,true)!==1||fmt.getUint16(2,true)!==1||fmt.getUint32(4,true)!==16000||fmt.getUint16(14,true)!==16||data.length%2)throw new Error('Verified input path requires 16 kHz mono 16-bit PCM WAV');
  const samples=new DataView(data.buffer,data.byteOffset,data.byteLength);return Int16Array.from({length:data.length/2},(_,i)=>samples.getInt16(i*2,true));
}
export async function resampler(wasm){
  const {instance}=await WebAssembly.instantiate(wasm,{env:{sin:Math.sin,sqrt:Math.sqrt,floor:Math.floor,ceil:Math.ceil}}),e=instance.exports;
  return (pcm,highQuality=true)=>{
    if(!(pcm instanceof Int16Array)||!pcm.length||pcm.length>960000)throw new Error('Expected bounded 16 kHz PCM samples');
    e.rs_reset();
    const capacity=Math.ceil(pcm.length*11025/16000)+256,input=e.rs_alloc(pcm.length*4),output=e.rs_alloc(capacity*4);
    if(!input||!output)throw new Error('Resampler allocation failed');
    const buffer=new Float32Array(e.memory.buffer,input,pcm.length);for(let i=0;i<pcm.length;i++)buffer[i]=pcm[i]/32768;
    let result;
    try{const count=e.rs_whole(highQuality?1:0,input,pcm.length,output,capacity);if(count<0)throw new Error(`Whole-buffer libresample failed: ${count}`);result=new Float32Array(e.memory.buffer,output,count).slice();}
    finally{e.rs_reset();}
    return result;
  };
}
const WINDOW=Float64Array.from({length:1024},(_,i)=>0.54-0.46*Math.cos(2*Math.PI*i/1024));
const DETECTOR_WINDOW=Float64Array.from({length:512},(_,i)=>0.54-0.46*Math.cos(2*Math.PI*i/512));
function magnitude(samples,offset,window=WINDOW,firstBin=1){
  const size=window.length,real=new Float64Array(size),imaginary=new Float64Array(size);
  for(let i=0;i<size;i++)real[i]=samples[offset+i]*window[i];
  for(let i=1,j=0;i<size;i++){let bit=size/2;while(j&bit){j^=bit;bit>>>=1;}j^=bit;if(i<j)[real[i],real[j]]=[real[j],real[i]];}
  for(let length=2;length<=size;length*=2){const angle=-2*Math.PI/length,wr=Math.cos(angle),wi=Math.sin(angle);for(let start=0;start<size;start+=length){let r=1,i=0;for(let j=0;j<length/2;j++){const left=start+j,right=left+length/2,tr=r*real[right]-i*imaginary[right],ti=r*imaginary[right]+i*real[right];real[right]=real[left]-tr;imaginary[right]=imaginary[left]-ti;real[left]+=tr;imaginary[left]+=ti;const next=r*wr-i*wi;i=r*wi+i*wr;r=next;}}}
  return Float32Array.from({length:size/2+1-firstBin},(_,i)=>Math.hypot(real[i+firstBin],imaginary[i+firstBin]));
}
export function detectorInput(samples,offset=0){
  if(!(samples instanceof Float32Array)||!Number.isInteger(offset)||offset<0||offset+55125>samples.length)throw new Error('Detector requires a real five-second 11,025 Hz window');
  const input=new Float32Array(214*257);
  for(let frame=0;frame<214;frame++)input.set(magnitude(samples,offset+frame*256,DETECTOR_WINDOW,0),frame*257);
  if(!input.every(Number.isFinite))throw new Error('Nonfinite detector spectrum');
  return input;
}
export function modelInputs(samples){
  if(!(samples instanceof Float32Array)||samples.length<22050||!samples.every(Number.isFinite))throw new Error('At least two seconds of finite 11,025 Hz audio required');
  const result=[];
  for(let start=0;start+22050<=samples.length;start+=11025){const input=new Float32Array(21504);for(let frame=0;frame<42;frame++)input.set(magnitude(samples,start+frame*512),frame*512);result.push(input);}
  return result;
}
