import {SSTable} from './sstable.mjs';
import {fields,metadata} from './proto.mjs';
import {referenceRoute,decodePostings} from './postings.mjs';
import {asymmetricDistances} from './config.mjs';
import {queryWeights,densityMetric,scorerBias,sequenceScore} from './score.mjs';
const f=Math.fround;
export const OBSERVED_STAGE1_HITS=1001;
export function quantizationFloor(lookup){
  if(!(lookup instanceof Float32Array)||lookup.length!==3072||!lookup.every(Number.isFinite))throw new Error('Expected finite AH lookup table');
  let result=0;
  for(let k=0;k<12;k++){let minimum=Infinity;for(let code=0;code<256;code++)minimum=Math.min(minimum,lookup[k*256+code]);result=f(result+minimum);}
  return result;
}
function key(tag,id){if(!Number.isInteger(id)||id<0||id>0xffffff)throw new Error('Invalid shard key ID');return Uint8Array.of(tag,id&255,(id>>>8)&255,(id>>>16)&255);}
function lowerBound(values,target){let low=0,high=values.length;while(low<high){const middle=(low+high)>>>1;if(values[middle]<target)low=middle+1;else high=middle;}return low;}
class Nearest{
  constructor(limit){this.limit=limit;this.rows=[];}
  add(row){
    const a=this.rows;
    if(a.length===this.limit&&row.distance>=a[0].distance)return;
    if(a.length<this.limit){a.push(row);let i=a.length-1;while(i){const p=(i-1)>>>1;if(a[p].distance>=a[i].distance)break;[a[p],a[i]]=[a[i],a[p]];i=p;}}
    else{a[0]=row;let i=0;while(true){const l=i*2+1,r=l+1;let largest=i;if(l<a.length&&a[l].distance>a[largest].distance)largest=l;if(r<a.length&&a[r].distance>a[largest].distance)largest=r;if(largest===i)break;[a[i],a[largest]]=[a[largest],a[i]];i=largest;}}
  }
  sorted(){return this.rows.slice().sort((a,b)=>a.distance-b.distance);}
}
export class ByteCache{
  constructor(limit){this.limit=limit;this.bytes=0;this.entries=new Map();}
  get(key){const item=this.entries.get(key);if(!item)return;this.entries.delete(key);this.entries.set(key,item);return item.value;}
  set(key,value,bytes){
    const previous=this.entries.get(key);if(previous){this.bytes-=previous.bytes;this.entries.delete(key);}
    if(bytes>this.limit)return;
    this.entries.set(key,{value,bytes});this.bytes+=bytes;
    while(this.bytes>this.limit){const oldest=this.entries.keys().next().value;this.bytes-=this.entries.get(oldest).bytes;this.entries.delete(oldest);}
  }
}
export function shardCaches(){return {leaves:new ByteCache(32*1024*1024),routes:new ByteCache(8*1024*1024)};}
export class Shard{
  constructor(file,name,book,caches=shardCaches()){this.table=new SSTable(file);this.name=name;this.book=book;this.leaves=caches.leaves;this.routes=caches.routes;}
  async leaf(id){
    const cacheKey=`${this.name}/${id}`,cached=this.leaves.get(cacheKey);if(cached)return cached;
    const bytes=await this.table.lookup(key(84,id));if(!bytes)return null;
    const parsed=[...fields(bytes)],codes=parsed.find(p=>p.number===1&&p.wire===2)?.value,packed=parsed.find(p=>p.number===3&&p.wire===2)?.value;
    if(!codes||!packed||codes.length%12)throw new Error('Invalid tree leaf');
    const result={codes,refs:decodePostings(packed,this.book,codes.length/12)};
    this.leaves.set(cacheKey,result,codes.buffer.byteLength+result.refs.buffer.byteLength);return result;
  }
  async route(id){const cacheKey=`${this.name}/${id}`,cached=this.routes.get(cacheKey);if(cached)return cached;const bytes=await this.table.lookup(key(82,id));if(!bytes)throw new Error('Reference row absent');const route=referenceRoute(bytes);this.routes.set(cacheKey,route,route.buffer.byteLength);return route;}
  async track(id){const bytes=await this.table.lookup(key(77,id));if(!bytes)throw new Error('Metadata row absent');return metadata(bytes);}
  async codeAt(id,time){
    const route=await this.route(id);if(time<0||time>=route.length)return null;
    const leafId=route[time],leaf=await this.leaf(leafId);if(!leaf)throw new Error('Reference points to absent leaf');
    let occurrence=0;for(let i=0;i<time;i++)if(route[i]===leafId)occurrence++;
    const row=lowerBound(leaf.refs,id)+occurrence;
    if(row>=leaf.refs.length||leaf.refs[row]!==id)throw new Error('Reference/leaf row mapping mismatch');
    return leaf.codes.subarray(row*12,row*12+12);
  }
  async timeAt(ref,leafId,row){
    const leaf=await this.leaf(leafId),route=await this.route(ref);let occurrence=row-lowerBound(leaf.refs,ref);
    for(let time=0;time<route.length;time++)if(route[time]===leafId){if(!occurrence)return time;occurrence--;}
    throw new Error('Posting occurrence absent from reference route');
  }
}
export function partitions(query,config){
  const rows=[];
  for(let i=0;i<1000;i++){let distance=0;for(let k=0;k<96;k++){const delta=f(query[k]-config.centroids[i*96+k]);distance=f(distance+f(delta*delta));}rows.push({id:i,distance});}
  return rows.sort((a,b)=>a.distance-b.distance).slice(0,config.partitionsToSearch).map(row=>row.id);
}
function codeDistance(lookup,codes,offset=0){let distance=0;for(let k=0;k<12;k++)distance=f(distance+lookup[k*256+codes[offset+k]]);return distance;}
export async function retrieve(queries,shards,config,{signal,onProgress=()=>{}}={}){
  if(!queries.length||queries.length>60||queries.some(q=>q.length!==96||!q.every(Number.isFinite)))throw new Error('Invalid query embeddings');
  const frames=[];
  for(let frame=0;frame<queries.length;frame++){
    const query=queries[frame],lookup=asymmetricDistances(query,config.codebooks),selected=partitions(query,config),nearest=new Nearest(OBSERVED_STAGE1_HITS);
    let scanned=0;
    for(const shard of shards){
      for(const id of selected){
        signal?.throwIfAborted();const leaf=await shard.leaf(id);if(!leaf)continue;
        for(let row=0;row<leaf.refs.length;row++)nearest.add({distance:codeDistance(lookup,leaf.codes,row*12),shard,leaf:id,row,ref:leaf.refs[row]});
        scanned+=leaf.refs.length;
      }
      onProgress({frame:frame+1,frames:queries.length,shard:shard.name,scanned});
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    const hits=nearest.sorted();if(hits.length<config.scorer.neighbors+1)throw new Error('Insufficient nearest neighbors for density estimate');
    frames.push({lookup,selected:new Set(selected),hits,minimum:quantizationFloor(lookup),nearestHit:hits[0].distance,kth:hits[config.scorer.neighbors].distance,scanned});
  }
  return frames;
}
export async function rerankCandidates(frames,config,{weights,metrics,bias,signal}){
  if(!Number.isInteger(config.candidatesToRerank)||config.candidatesToRerank<1)throw new Error('Expected candidate rerank count');
  const groups=new Map();
  for(let frame=0;frame<frames.length;frame++)for(const hit of frames[frame].hits){
    const id=`${hit.shard.name}/${hit.ref}`;
    if(!groups.has(id))groups.set(id,{shard:hit.shard,ref:hit.ref,distances:Array(frames.length).fill(Infinity),hits:[]});
    const group=groups.get(id);group.distances[frame]=Math.min(group.distances[frame],hit.distance);group.hits.push({frame,hit});
  }
  const score=distances=>sequenceScore(distances,{bias,scale:config.scorer.distanceScale,weights,metrics});
  const ranked=[...groups.values()].map(group=>({...group,score:score(group.distances)})).sort((a,b)=>b.score-a.score),selected=ranked.slice(0,config.candidatesToRerank);
  const candidates=[];let evaluatedDistances=0,retainedValues=0,fetchedAlignments=0;
  for(const group of selected){
    signal?.throwIfAborted();await new Promise(resolve=>setTimeout(resolve,0));
    const alignments=new Map();
    for(const {frame,hit}of group.hits){
      const offset=await group.shard.timeAt(group.ref,hit.leaf,hit.row)-frame;
      if(!alignments.has(offset))alignments.set(offset,Array(frames.length).fill(Infinity));
      const distances=alignments.get(offset);distances[frame]=Math.min(distances[frame],hit.distance);
    }
    const route=await group.shard.route(group.ref);
    for(const [offset,distances]of alignments){
      signal?.throwIfAborted();if(candidates.length%64===0)await new Promise(resolve=>setTimeout(resolve,0));let fetched=false;
      for(let frame=0;frame<frames.length;frame++){
        if(Number.isFinite(distances[frame])){retainedValues++;continue;}
        const time=offset+frame;
        if(time>=0&&time<route.length&&!frames[frame].selected.has(route[time])){
          const code=await group.shard.codeAt(group.ref,time);distances[frame]=codeDistance(frames[frame].lookup,code);evaluatedDistances++;fetched=true;
        }
      }
      if(fetched)fetchedAlignments++;
      candidates.push({shard:group.shard,ref:group.ref,offset,score:score(distances),distances});
    }
  }
  return {candidates,pass1ScorerCalls:ranked.length,selectedTracks:selected.length,pass2ScorerCalls:candidates.length,evaluatedDistances,retainedValues,fetchedAlignments,pass1Selection:selected.map(({shard,ref,score,distances})=>({shard:shard.name,ref,score,distances}))};
}
export async function matchQueries(queries,shards,config,population,{signal,onProgress,diagnostics=false}={}){
  const frames=await retrieve(queries,shards,config,{signal,onProgress}),weights=queryWeights(queries,config.scorer),metrics=frames.map(frame=>densityMetric(frame.minimum,frame.kth,population,config.scorer).metric),bias=scorerBias(weights,population,config.scorer);
  const reranked=await rerankCandidates(frames,config,{weights,metrics,bias,signal}),{candidates}=reranked;
  candidates.sort((a,b)=>b.score-a.score);
  const results=[];
  const picked=[],seenTracks=new Set();
  for(const candidate of candidates){const key=`${candidate.shard.name}/${candidate.ref}`;if(!Number.isFinite(candidate.score)||seenTracks.has(key))continue;seenTracks.add(key);picked.push(candidate);if(picked.length===16)break;}
  for(const candidate of picked)results.push({metadata:await candidate.shard.track(candidate.ref),shard:candidate.shard.name,referenceIndex:candidate.ref,offset:candidate.offset,score:candidate.score,distances:candidate.distances});
  return {populationEstimate:population,weights:[...weights],metrics,bias,frames:frames.map(({minimum,nearestHit,kth,scanned,hits})=>({minimum,nearestHit,kth,scanned,retainedHits:hits.length,candidateReferences:new Set(hits.map(hit=>`${hit.shard.name}/${hit.ref}`)).size})),hypotheses:candidates.length,pass1ScorerCalls:reranked.pass1ScorerCalls,selectedTracks:reranked.selectedTracks,pass2ScorerCalls:reranked.pass2ScorerCalls,evaluatedDistances:reranked.evaluatedDistances,retainedValues:reranked.retainedValues,fetchedAlignments:reranked.fetchedAlignments,candidates:results,...(diagnostics?{pass1Selection:reranked.pass1Selection,allAlignments:candidates.map(({shard,ref,offset,score,distances})=>({shard:shard.name,ref,offset,score,distances}))}:{}),treeSelectionDifferentialVerified:false,alignmentMaskDifferentialVerified:false,alignmentCompletionPolicy:'Two-pass top-track reranking with retained exact-alignment hits, unsearched-leaf fallback and searched/unretained Infinity; native fixture scope only.',candidateHitPolicy:'Up to 1001 stage-one hits per frame, observed native limit; config source unresolved.',densityMinimumPolicy:'Sequential float32 sum of LUT subspace minima',densityNeighborRank:config.scorer.neighbors+1};
}
