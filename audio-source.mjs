import {pcmWav} from './audio-front.mjs';

export function quantize(samples){
  if(!(samples instanceof Float32Array)||!samples.every(Number.isFinite))throw new Error('Expected finite audio samples');
  return Int16Array.from(samples,value=>Math.max(-32768,Math.min(32767,Math.round(value*32768))));
}
export async function audioPcm(samples,sampleRate){
  if(!(samples instanceof Float32Array)||!samples.every(Number.isFinite)||!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>192000||!samples.length||samples.length>sampleRate*12)throw new Error('Expected at most 12 seconds of finite audio');
  if(sampleRate===16000)return quantize(samples);
  const context=new OfflineAudioContext(1,Math.floor(samples.length*16000/sampleRate),16000);
  const buffer=context.createBuffer(1,samples.length,sampleRate);buffer.copyToChannel(samples,0);
  const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);source.start();
  try{const rendered=await context.startRendering(),values=rendered.getChannelData(0),pcm=quantize(values);values.fill(0);return pcm;}
  finally{source.disconnect();buffer.getChannelData(0).fill(0);}
}
export async function filePcm(file,seconds,offset=0){
  if(!file||file.size>32*1024*1024)throw new Error('Choose a local audio file of at most 32 MiB');
  if(!Number.isInteger(seconds)||seconds<2||seconds>12||!Number.isFinite(offset)||offset<0)throw new Error('Invalid audio range');
  const bytes=new Uint8Array(await file.arrayBuffer());
  let exact;
  try{exact=pcmWav(bytes);}catch{}
  if(exact){
    try{
      const start=Math.floor(offset*16000),end=start+seconds*16000;
      if(end>exact.length)throw new Error(`At least ${seconds} real seconds must remain. No zero padding is used.`);
      return {pcm:exact.slice(start,end),conversion:'Exact 16 kHz PCM WAV',captureFrontendDifferentialVerified:true};
    }finally{exact.fill(0);bytes.fill(0);}
  }
  const context=new OfflineAudioContext(1,1,16000);
  const decoded=await context.decodeAudioData(bytes.buffer);if(bytes.byteLength)bytes.fill(0);
  const start=Math.floor(offset*decoded.sampleRate),count=Math.round(seconds*decoded.sampleRate);
  const mono=new Float32Array(count);
  try{
    if(start+count>decoded.length)throw new Error(`At least ${seconds} real seconds must remain. No zero padding is used.`);
    for(let channel=0;channel<decoded.numberOfChannels;channel++){
      const values=decoded.getChannelData(channel);
      for(let i=0;i<count;i++)mono[i]+=values[start+i]/decoded.numberOfChannels;
    }
    return {pcm:await audioPcm(mono,decoded.sampleRate),conversion:'Browser decoded and converted to mono 16 kHz PCM',captureFrontendDifferentialVerified:false};
  }finally{mono.fill(0);for(let channel=0;channel<decoded.numberOfChannels;channel++)decoded.getChannelData(channel).fill(0);}
}
