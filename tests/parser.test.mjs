import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {varint, fields} from '../proto.mjs';
import {crc32c, snappy, entries, SSTable} from '../sstable.mjs';
import {distanceKernel} from '../distance.mjs';

test('protobuf validates lengths and uint64 overflow', () => {
  assert.deepEqual(varint(Uint8Array.of(172,2)),[300,2]);
  assert.throws(()=>varint(Uint8Array.of(128)),/Truncated/);
  assert.throws(()=>varint(Uint8Array.from({length:10},()=>255)),/uint64/);
  assert.throws(()=>[...fields(Uint8Array.of(10,3,1))],/Truncated/);
  assert.throws(()=>[...fields(Uint8Array.of(0))],/Invalid/);
});

test('raw Snappy supports literals and overlapping copies with budgets', () => {
  assert.equal(new TextDecoder().decode(snappy(Uint8Array.of(5,0,97,1,1))),'aaaaa');
  assert.throws(()=>snappy(Uint8Array.of(5,0,97,1,0)),/Invalid/);
  assert.throws(()=>snappy(Uint8Array.of(5,0,97,1,1),4),/budget/);
  assert.throws(()=>snappy(Uint8Array.of(2,0,97)),/mismatch/);
});

test('CRC32C uses Castagnoli polynomial', () => {
  assert.equal(crc32c(new TextEncoder().encode('123456789')),0xe3069283);
});

test('SSTable entries reject key prefix and restart corruption', () => {
  const valid = Uint8Array.of(0,1,1,77,10,0,0,0,0,1,0,0,0);
  assert.deepEqual([...entries(valid)].map(e=>[...e.key]),[[77]]);
  const invalid = valid.slice(); invalid[0] = 1;
  assert.throws(()=>[...entries(invalid)],/Invalid/);
  invalid[0] = 0; invalid[5] = 1;
  assert.throws(()=>[...entries(invalid)],/restart/);
});

test('portable WASM distance uses finite 96-D input only', async t => {
  let bytes;
  try { bytes = await readFile(new URL('../distance.wasm', import.meta.url)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; t.skip('Run npm run build:wasm first'); return; }
  const l2 = await distanceKernel(bytes);
  const query = new Float32Array(96).fill(2);
  const rows = new Float32Array(192); rows.fill(2,0,96); rows.fill(1,96);
  assert.deepEqual([...l2(query,rows)],[0,96]);
  assert.throws(()=>l2(new Float32Array(95),rows),/96-D/);
  query[3] = NaN; assert.throws(()=>l2(query,rows),/Non-finite/);
});

test('actual v3 shard is parsed and corrupted payload is rejected', async t => {
  let bytes;
  try { bytes = await readFile(new URL('../../data/shards/v3_US0b8898e9bbb74fb3fee84e586c0219a4.leveldb', import.meta.url)); }
  catch(error) { if (error.code !== 'ENOENT') throw error; t.skip('Optional local Google shard absent'); return; }
  const result = await new SSTable(new Blob([bytes])).inspect();
  const span=await new SSTable(new Blob([bytes])).referenceSpan();
  assert.equal(span,670853);assert.equal(Math.fround(Math.fround(span)*Math.fround(.77596563)),520558.875);
  assert.equal(result.leaves,1000);
  assert.equal(result.metadata,result.references);
  assert.ok(result.metadata > 2000);
  assert.ok(result.ahCodes > 100000);
  bytes[0] ^= 1;
  await assert.rejects(new SSTable(new Blob([bytes])).inspect(),/CRC32C/);
});
test('ApproximateOffsetOf uses index separators and metaindex fallback, not row lengths',async()=>{
  const table=new SSTable(new Blob([new Uint8Array(48)]));table.metaindexOffset=999;
  table.index=async()=>[{key:Uint8Array.of(82,0),handle:{offset:10}},{key:Uint8Array.of(83),handle:{offset:30}},{key:Uint8Array.of(84,0),handle:{offset:80}}];
  assert.equal(await table.approximateOffset(Uint8Array.of(83)),30);
  assert.equal(await table.referenceSpan(),20);
  assert.equal(await table.approximateOffset(Uint8Array.of(90)),999);
});
