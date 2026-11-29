import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {softplus32,inverseSoftplus32,sequenceScore,parseNativeJson} from '../score.mjs';
test('stable softplus, inverse and missing frames preserve native semantics',()=>{
  assert.equal(softplus32(-Infinity),0);assert.equal(inverseSoftplus32(0),-Infinity);
  assert.ok(Math.abs(inverseSoftplus32(softplus32(3))-3)<1e-6);
  assert.equal(sequenceScore([Infinity],{bias:0,scale:1,weights:[1],metrics:[0]}),-Infinity);
  assert.equal(sequenceScore([],{bias:0,scale:1,weights:[],metrics:[]}),-Infinity);
  assert.throws(()=>sequenceScore([1],{bias:0,scale:1,weights:[],metrics:[]}),/Invalid/);
});
test('native JSON Infinity is parsed without executing input or altering strings',()=>{
  const value=parseNativeJson('{"name":"Infinity","d":[Infinity,-Infinity]}');
  assert.equal(value.name,'Infinity');assert.deepEqual(value.d,[Infinity,-Infinity]);
});
test('captured native scorer calls agree within measured float tolerance',async t=>{
  let capture;
  try{capture=parseNativeJson(await readFile(new URL('../../artifacts/audit-opus/capture_scorer/cumbia12_hq_27.json',import.meta.url),'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;t.skip('Optional native scorer capture absent');return;}
  for(const row of capture.scorer.slice(0,100)){const result=sequenceScore(row.d,{bias:row.b,scale:row.s,weights:row.w,metrics:row.m});assert.ok(result===row.ret||Math.abs(result-row.ret)<=1e-5);}
});
