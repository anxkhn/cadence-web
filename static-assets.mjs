export const PUBLIC_ASSETS=[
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
export const APP_CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://*.clarity.ms https://www.clarity.ms https://scripts.clarity.ms https://c.bing.com https://*.bing.com; style-src 'self'; font-src 'self'; connect-src 'self' https://storage.googleapis.com https://*.clarity.ms https://www.clarity.ms https://scripts.clarity.ms https://c.bing.com https://*.bing.com; media-src 'self' blob:; img-src 'self' https://*.clarity.ms https://www.clarity.ms https://scripts.clarity.ms https://c.bing.com https://*.bing.com; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
