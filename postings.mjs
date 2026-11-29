import {sha256} from './config.mjs';

const LIBRARIES={
  cf1d6b369dca5e7ae055a6d8e2173986a7f0cc930b9b8d2fe323526f26278f7f:{size:5074880,offset:0x2173c},
  a1c964e92aaa95a943dc1e01dbee8d947e18bcbb46657a64a6737e04d47bd634:{size:5053872,offset:0x24320}
};

export async function postingCodebook(file){
  if(file.size>6*1024*1024)throw new Error('Native artifact exceeds budget');
  const library=LIBRARIES[await sha256(file)];
  if(!library||file.size!==library.size)throw new Error('Pinned NNFP v3 library required for posting codebook');
  const bytes=new Uint8Array(await file.slice(library.offset,library.offset+1024).arrayBuffer());
  if(await sha256(new Blob([bytes]))!=='85cbf24799ba0863513518b97a882b27b339a4fef2057e1ff46d4fe2b0dee72e')throw new Error('Posting codebook digest differs');
  const view=new DataView(bytes.buffer);
  const nodes=[{left:-1,right:-1,symbol:-1}];
  for(let symbol=0;symbol<256;symbol++){
    const word=view.getUint32(symbol*4,true),length=word>>>27,code=word&0x7ffffff;
    if(!length||length>24||code>=2**length)throw new Error('Invalid posting Huffman code');
    let node=0;
    for(let bit=0;bit<length;bit++){
      if(nodes[node].symbol>=0)throw new Error('Posting codebook has a prefix collision');
      const side=(code>>>bit)&1?'right':'left';
      if(nodes[node][side]<0){nodes[node][side]=nodes.length;nodes.push({left:-1,right:-1,symbol:-1});}
      node=nodes[node][side];
    }
    if(nodes[node].symbol>=0||nodes[node].left>=0||nodes[node].right>=0)throw new Error('Posting codebook has a prefix collision');
    nodes[node].symbol=symbol;
  }
  return nodes;
}

export function referenceRoute(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length%5||bytes.length>128*1024)throw new Error('Reference route must contain bounded five-byte groups');
  const output=new Uint16Array(bytes.length/5*4);
  for(let pos=0;pos<bytes.length;pos+=5)for(let lane=0;lane<4;lane++)output[pos/5*4+lane]=bytes[pos+lane]|(((bytes[pos+4]>>>(lane*2))&3)<<8);
  let end=output.length;
  while(end&&output[end-1]===1023)end--;
  for(let i=0;i<end;i++)if(output[i]>=1000)throw new Error('Invalid interior reference leaf ID');
  return output.subarray(0,end);
}

class Bits{
  constructor(bytes){this.bytes=bytes;this.position=0;}
  read(width){
    if(!Number.isInteger(width)||width<1||width>32||this.position+width>this.bytes.length*8)throw new Error('Truncated posting bitstream');
    let value=0,shift=0;
    while(width){
      const offset=this.position&7,count=Math.min(width,8-offset);
      value+=((this.bytes[this.position>>>3]>>>offset)&((1<<count)-1))*2**shift;
      this.position+=count;shift+=count;width-=count;
    }
    return value;
  }
}

export function decodePostings(bytes,book,expectedCount){
  if(!(bytes instanceof Uint8Array)||bytes.length>65536||!Number.isSafeInteger(expectedCount)||expectedCount<0||expectedCount>524288)throw new Error('Posting input exceeds budget');
  const reader=new Bits(bytes),output=new Uint32Array(expectedCount);
  let count=0,previous=0;
  while(true){
    let node=0;
    while(book[node].symbol<0){node=reader.read(1)?book[node].right:book[node].left;if(node<0)throw new Error('Invalid posting Huffman prefix');}
    let delta=book[node].symbol;
    if(delta===255){
      let groups=1;
      while(reader.read(1)){if(++groups>8)throw new Error('Posting escape exceeds uint32');}
      let base=0;
      for(let i=1;i<groups;i++)base+=2**(4*i);
      delta=base+reader.read(groups*4);
      if(delta===0){if(count!==expectedCount)throw new Error('Posting count differs from AH row count');return output;}
    }
    if(count>=expectedCount||delta>0xffffff-previous)throw new Error('Posting reference ID/count exceeds budget');
    previous+=delta;
    output[count++]=previous;
  }
}
