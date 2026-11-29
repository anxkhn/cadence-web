const PUBLIC_ASSETS=[
  './','./index.html','./style.css','./app.mjs','./cadence.mjs','./cadence-state.mjs','./datasets.mjs','./mutation.mjs','./static-assets.mjs','./sw.js',
  './manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png',
  './cache.mjs','./active-corpus.mjs','./google-storage.mjs','./config.mjs','./model-region.mjs',
  './model-runtime.mjs','./model-backend.mjs','./model-cache.mjs','./detector-runtime.mjs','./recognize.mjs',
  './matcher.mjs','./postings.mjs','./score.mjs','./audio-front.mjs','./audio-source.mjs',
  './capture.mjs','./capture-worklet.js','./resampler/LICENSE-BSD.txt',
  './proto.mjs','./sstable.mjs','./distance.mjs','./distance.wasm','./nnfp.wasm',
  './resample.wasm','./gpu/model.mjs','./gpu/kernels.mjs',
  './ui.mjs','./orb.mjs','./clarity.js','./llms.txt','./fonts/schibsted-grotesk-latin.woff2','./fonts/OFL.txt',
];
const CACHE='cadence-static-v13';
const OLD=/^(?:vector-music-static-app|cadence-static)-/;
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PUBLIC_ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE&&OLD.test(key)).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
  const scope=new URL('./',self.location).pathname;
  if(event.request.mode==='navigate'&&(url.pathname===scope||url.pathname===`${scope}index.html`)){
    event.respondWith(caches.open(CACHE).then(async cache=>{
      try{const res=await fetch(event.request);if(res&&res.ok)return res;}catch{}
      return (await cache.match('./index.html'))||fetch(event.request);
    }));
    return;
  }
  if(!PUBLIC_ASSETS.some(path=>new URL(path,self.location).pathname===url.pathname))return;
  // Network first keeps HTML, CSS and JS from mixing versions after a deploy; the cache is the offline fallback.
  event.respondWith(caches.open(CACHE).then(async cache=>{
    try{const res=await fetch(event.request);if(res&&res.ok){cache.put(event.request,res.clone()).catch(()=>{});return res;}}catch{}
    return (await cache.match(event.request))||fetch(event.request);
  }));
});
