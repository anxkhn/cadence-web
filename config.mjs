import {fields} from './proto.mjs';

export const CONFIG_SHA256 = 'b55bde286a788ac53b29f9a89e07a74171eb2e83fb47e51a9d5c8c6d305434d7';
let hashTail=Promise.resolve();
export async function sha256(blob) {
  const work=async()=>{
    const bytes=new Uint8Array(await blob.arrayBuffer());
    try{const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');}
    finally{bytes.fill(0);}
  };
  const result=hashTail.then(work,work);hashTail=result.then(()=>{},()=>{});return result;
}
const messages = (bytes, number) => [...fields(bytes)].filter(f=>f.number === number && f.wire === 2).map(f=>f.value);
function single(bytes, number) {
  const matches = messages(bytes, number);
  if (matches.length !== 1) throw new Error(`Expected one config field ${number}`);
  return matches[0];
}
function vector(bytes, size) {
  const values = single(bytes,1);
  if (values.length !== size * 4) throw new Error('Unexpected config vector dimensions');
  const view = new DataView(values.buffer,values.byteOffset,values.byteLength);
  const out = Float32Array.from({length:size},(_,i)=>view.getFloat32(i*4,true));
  if (!out.every(Number.isFinite)) throw new Error('Non-finite config vector');
  return out;
}
export function partitionCount(matcher){
  const values=[...fields(matcher)].filter(field=>field.number===5);
  const field=values.at(-1),count=field?field.value:20;
  if(field&&field.wire!==0||!Number.isInteger(count)||count<1||count>1000)throw new Error('Invalid partition search count');
  return count;
}
export function candidateRerankCount(matcher){
  const field=[...fields(matcher)].filter(field=>field.number===2).at(-1);
  if(!field||field.wire!==0||!Number.isInteger(field.value)||field.value<1||field.value>1000)throw new Error('Invalid candidate rerank count');
  return field.value;
}
export async function parseConfig(blob) {
  if (blob.size !== 500745 || await sha256(blob) !== CONFIG_SHA256) throw new Error('Config is not the pinned NowPlaying 1.3.5 v3 config');
  const matcher = single(new Uint8Array(await blob.arrayBuffer()),13);
  const scalars = new Map([...fields(matcher)].filter(f=>f.wire===0).map(f=>[f.number,f.value]));
  if (scalars.get(1)!==1000) throw new Error('Unexpected partition configuration');
  const leaves = messages(single(matcher,4),1);
  const spaces = messages(single(matcher,3),1);
  if (leaves.length!==1000 || spaces.length!==12) throw new Error('Unexpected tree/codebook counts');
  const centroids = new Float32Array(1000*96), codebooks = new Float32Array(12*256*8);
  leaves.forEach((leaf,i)=>centroids.set(vector(leaf,96),i*96));
  spaces.forEach((space,i)=>{
    const codes=messages(space,1);
    if(codes.length!==256)throw new Error('Unexpected AH code count');
    codes.forEach((code,j)=>codebooks.set(vector(code,8),(i*256+j)*8));
  });
  const scorerFields=[...fields(single(matcher,6))];
  const scorerNames={8:'densityFraction',9:'distanceScale',10:'densityOffset',11:'redundancySlope',12:'redundancyOffset',13:'densityExponent',14:'densitySlope',15:'biasCurve',16:'biasOffset'};
  const scorer={};
  for(const field of scorerFields){if(field.number===7&&field.wire===0)scorer.neighbors=field.value;else if(scorerNames[field.number]&&field.wire===5)scorer[scorerNames[field.number]]=new DataView(field.value.buffer,field.value.byteOffset,4).getFloat32(0,true);}
  if(scorer.neighbors!==200||Object.keys(scorer).length!==10||!Object.values(scorer).every(Number.isFinite))throw new Error('Unexpected scorer configuration');
  return {partitions:1000, partitionsToSearch:partitionCount(matcher), candidatesToRerank:candidateRerankCount(matcher), dimensions:96, centroids, codebooks,scorer};
}

export function asymmetricDistances(query, codebooks) {
  if (!(query instanceof Float32Array) || query.length!==96 || !(codebooks instanceof Float32Array) || codebooks.length!==24576 || !query.every(Number.isFinite) || !codebooks.every(Number.isFinite)) throw new Error('Invalid AH input');
  const lookup=new Float32Array(12*256);
  for(let space=0;space<12;space++)for(let code=0;code<256;code++){
    let sum=0;
    for(let dim=0;dim<8;dim++){
      const delta=Math.fround(query[space*8+dim]-codebooks[(space*256+code)*8+dim]);
      sum=Math.fround(sum+Math.fround(delta*delta));
    }
    lookup[space*256+code]=sum;
  }
  return lookup;
}
