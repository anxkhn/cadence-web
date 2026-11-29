import test from 'node:test';
import assert from 'node:assert/strict';
import {objectName,objectUrl,selectPacks,Crc32c,metadataCrc} from '../google-storage.mjs';
test('official XML object URLs translate only within the fixed Google bucket',()=>{
  const name='updatable_db_v3/20261122-030037/manifest.json';
  assert.equal(objectName(`https://storage.googleapis.com/music-iq-db/${name}`),name);
  assert.equal(objectUrl(name,true),'https://storage.googleapis.com/storage/v1/b/music-iq-db/o/updatable_db_v3%2F20261122-030037%2Fmanifest.json?alt=media');
  assert.throws(()=>objectName('https://evil.example/music-iq-db/static/tree_core_shard'),/official/);
  assert.throws(()=>objectUrl('../secret',true),/Unsupported/);
  assert.throws(()=>objectUrl(name,true,'1&evil=x'),/generation/);
});
test('stream CRC32C matches the Google big-endian base64 convention',()=>{
  const crc=new Crc32c();crc.update(new TextEncoder().encode('1234'));crc.update(new TextEncoder().encode('56789'));
  assert.equal(crc.digest(),0xe3069283);assert.equal(metadataCrc('4waSgw=='),crc.digest());
});
test('selected packs reject duplicate names and alternate bucket objects',()=>{
  const name='US'+'a'.repeat(32),pack={name,size:10,download_urls:[`https://storage.googleapis.com/music-iq-db/updatable_db_v3/20261122-030037/${name}`]};
  assert.equal(selectPacks({packs:[pack]},'US',false).length,1);
  assert.throws(()=>selectPacks({packs:[pack,pack]},'US',false),/Invalid/);
  assert.throws(()=>selectPacks({packs:[{...pack,download_urls:['https://evil.example/blob']}]},'US',false),/official/);
});
