import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {PUBLIC_ASSETS} from '../static-assets.mjs';
import {regionPacks} from '../datasets.mjs';
import {ORB_STYLES,readOrbPreference,writeOrbPreference,resolveOrbStyle} from '../orb.mjs';

const read=path=>readFile(new URL(`../${path}`,import.meta.url));

test('manifest is installable and stays relative to its subpath',async()=>{
  const manifest=JSON.parse(await read('manifest.webmanifest'));
  assert.equal(manifest.name,'Cadence');assert.ok(manifest.short_name);assert.ok(manifest.description);
  assert.equal(manifest.display,'standalone');assert.match(manifest.theme_color,/^#/);assert.match(manifest.background_color,/^#/);
  for(const key of ['start_url','scope','id'])assert.ok(manifest[key].startsWith('./'),key);
  const png=manifest.icons.filter(icon=>icon.type==='image/png');
  assert.ok(png.some(icon=>icon.sizes==='192x192'));assert.ok(png.some(icon=>icon.sizes==='512x512'&&icon.purpose==='any'));
  assert.ok(png.some(icon=>icon.purpose==='maskable'));
  for(const icon of manifest.icons){
    assert.ok(icon.src.startsWith('./'),icon.src);assert.ok(PUBLIC_ASSETS.includes(icon.src),icon.src);
    const bytes=await read(icon.src.slice(2));
    if(icon.type==='image/png'){const [w,h]=icon.sizes.split('x').map(Number);assert.equal(bytes.readUInt32BE(16),w);assert.equal(bytes.readUInt32BE(20),h);}
  }
});

test('index links only relative assets that are cached offline',async()=>{
  const html=(await read('index.html')).toString();
  assert.match(html,/rel="apple-touch-icon" href="\.\/apple-touch-icon\.png"/);
  for(const [,url]of html.matchAll(/(?:href|src)="([^"#]+)"/g)){
    if(/^https:/.test(url))continue;
    assert.ok(url.startsWith('./'),url);assert.ok(PUBLIC_ASSETS.includes(url),url);await access(new URL(`../${url.slice(2)}`,import.meta.url));
  }
  for(const [,tag]of html.matchAll(/<a ([^>]*href="https:[^>]*)>/g))assert.match(tag,/rel="noreferrer"/);
});

test('setup waits for a tap and shows only the regional library row',async()=>{
  const html=(await read('index.html')).toString();
  assert.doesNotMatch(html,/step-model|Recognition model/);
  assert.match(html,/id="prep-library"/);
  assert.match(html,/https:\/\/github\.com\/anxkhn\/cadence-web"/);
  assert.match(html,/https:\/\/github\.com\/anxkhn\/cadence-core"/);
  assert.match(html,/https:\/\/labs\.anaskhan\.me"/);
  const source=(await read('cadence.mjs')).toString();
  const confirm=source.indexOf('await confirmLibrary('),install=source.indexOf('await installRegion(');
  assert.ok(confirm>0&&confirm<install,'confirmLibrary must run before installRegion');
  assert.match(source,/await new Promise\(resolve=>\{startLibrary=resolve;\}\)/);
  assert.match(source,/#prep-start'\)\.onclick/);
});

test('regionPacks keeps core plus the regional limit',()=>{
  const pack=name=>({name,size:10,download_urls:[name==='core'?'https://storage.googleapis.com/music-iq-db/static/tree_core_shard':`https://storage.googleapis.com/music-iq-db/updatable_db_v3/20260101-000000/${name}`]});
  const manifest={packs:[pack('core'),...Array.from({length:5},(_,i)=>pack(`US${String(i).padStart(32,'0')}`)),pack(`IN${'0'.repeat(32)}`)]};
  const packs=regionPacks(manifest,'US',true,3);
  assert.deepEqual(packs.map(p=>p.name.slice(0,4)),['core','US00','US00','US00']);
});

test('orb styles expose 9 options, shuffle avoids repeating the last pick, and preferences persist',()=>{
  assert.equal(ORB_STYLES.length,9);
  assert.ok(!ORB_STYLES.some(s=>s.id==='cymatic'));
  const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
  assert.equal(readOrbPreference(storage),'shuffle');
  writeOrbPreference('ferrofluid',storage);assert.equal(readOrbPreference(storage),'ferrofluid');
  assert.equal(resolveOrbStyle('ferrofluid',storage),'ferrofluid');
  writeOrbPreference('shuffle',storage);assert.equal(readOrbPreference(storage),'shuffle');
  const first=resolveOrbStyle('shuffle',storage,()=>0),second=resolveOrbStyle('shuffle',storage,()=>0);
  assert.notEqual(first,second);
});
