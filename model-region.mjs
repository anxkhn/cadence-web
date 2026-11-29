import {sha256} from './config.mjs';
const LIBRARIES={
  cf1d6b369dca5e7ae055a6d8e2173986a7f0cc930b9b8d2fe323526f26278f7f:{architecture:'arm64-v8a',offset:0x6f140,firstOffset:0x6eeac,size:5074880,machine:183},
  a1c964e92aaa95a943dc1e01dbee8d947e18bcbb46657a64a6737e04d47bd634:{architecture:'x86_64',offset:0x71984,firstOffset:0x716f0,size:5053872,machine:62}
};
export async function extractEmbeddedRegion(file){
  if(file.size>6*1024*1024)throw new Error('Native artifact exceeds the pinned library budget');
  const digest=await sha256(file),library=LIBRARIES[digest];
  if(!library||file.size!==library.size)throw new Error('Only the pinned NowPlaying 1.3.5 NNFP v3 ELF libraries are supported');
  const header=new Uint8Array(await file.slice(0,64).arrayBuffer());
  if(header[0]!==127||header[1]!==69||header[2]!==76||header[3]!==70||header[4]!==2||header[5]!==1||new DataView(header.buffer).getUint16(18,true)!==library.machine)throw new Error('Unexpected ELF header');
  const region=new Uint8Array(await file.slice(library.offset,library.offset+3547136).arrayBuffer());
  const regionSha256=await sha256(new Blob([region]));
  if(regionSha256!=='97778f3e837e4f7ed81d71510e41871fcf2232ade8abdf109eb0b7c4213fa930')throw new Error('Embedded region digest differs');
  const firstBytes=new Uint8Array(await file.slice(library.firstOffset,library.firstOffset+256).arrayBuffer());
  if(await sha256(new Blob([firstBytes]))!=='f44c10f8e76a2441e0b5fada1b111bca213ad3cc3363453281a94b63b2f7bac2')throw new Error('First-layer parameter digest differs');
  const view=new DataView(firstBytes.buffer);
  const firstLayerWeights=Float32Array.from({length:64},(_,i)=>view.getFloat32(i*4,true));
  return {architecture:library.architecture,librarySha256:digest,regionSha256,region,firstLayerWeights,firstLayer:{matrixShape:[16,4],layout:'column-major',sha256:'f44c10f8e76a2441e0b5fada1b111bca213ad3cc3363453281a94b63b2f7bac2'},bytes:region.length,float32Slots:region.length/4,modelDomainGraphRecovered:true,recognizerReady:false,blockers:['Exact PCM preprocessing is unrecovered','Native retrieval and sequence scoring are not ported']};
}

export async function extractModelParameters(file){
  if(file.size>6*1024*1024)throw new Error('Native artifact exceeds budget');
  const digest=await sha256(file),library=LIBRARIES[digest];
  if(!library||file.size!==library.size)throw new Error('Pinned NNFP v3 library required');
  const bytes=new Uint8Array(await file.slice(library.firstOffset,library.firstOffset+3550848).arrayBuffer());
  const parameterSha256=await sha256(new Blob([bytes]));
  if(parameterSha256!=='4c49c7c0ed94498ab34a530ff89f07bf55884e0f38329641cd2c6dd908086e9d')throw new Error('Parameter payload hash differs');
  const view=new DataView(bytes.buffer);
  return {parameters:Float32Array.from({length:887712},(_,i)=>view.getFloat32(i*4,true)),parameterSha256};
}
