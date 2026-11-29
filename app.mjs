import {activeCorpus} from './active-corpus.mjs';
import {savedModel} from './model-cache.mjs';
import {recognizePcm} from './recognize.mjs';
import {filePcm} from './audio-source.mjs';
import {captureAudio} from './capture.mjs';
import {installRegion,listDatasets,deleteLibrary,activateDataset} from './datasets.mjs';
import {progressBar,morphHeight,animateDetails,segmentedThumb} from './ui.mjs';
import {ORB_STYLES,readOrbPreference,writeOrbPreference} from './orb.mjs';
import {formatBytes,detectRegion,regionName,SUPPORTED_REGIONS,writeReadyHint} from './cadence-state.mjs';
import {beginMutation,isMutating,onMutationChange} from './mutation.mjs';

const $=selector=>document.querySelector(selector);
const persistent=!!navigator.storage?.getDirectory;
let libraryTask=null,testRun=null,testFile=null;

// Regional libraries
const select=$('#region-select');
const suggested=detectRegion(),regionBar=progressBar($('#region-bar'));
function renderRegions(installed=new Set()){
  const option=code=>{const item=document.createElement('option');item.value=code;item.textContent=`${regionName(code)}${installed.has(code)?' · installed':''}`;return item;};
  const top=document.createElement('optgroup'),rest=document.createElement('optgroup');
  top.label='Suggested for your location';top.append(option(suggested));
  rest.label='All regions';rest.append(...SUPPORTED_REGIONS.filter(code=>code!==suggested).map(option));
  const value=select.value||suggested;select.replaceChildren(top,rest);select.value=value;
}
renderRegions();

// Listening animation style selector (defaults to shuffling on each refresh).
const orbSelect=$('#orb-style');
if(orbSelect){
  const opt=(value,text)=>Object.assign(document.createElement('option'),{value,textContent:text});
  orbSelect.replaceChildren(opt('shuffle','Shuffle on refresh'),...ORB_STYLES.map(s=>opt(s.id,s.name)));
  orbSelect.value=readOrbPreference();
  orbSelect.onchange=()=>{writeOrbPreference(orbSelect.value);window.dispatchEvent(new CustomEvent('cadence:orb-style',{detail:orbSelect.value}));};
}

function libraryBusy(){
  const busy=!!libraryTask||isMutating()||!!testRun;
  for(const button of document.querySelectorAll('#lib-list button,#region-install,#reset-storage'))button.disabled=busy;
  select.disabled=busy;
}
function setRegionProgress(fraction){
  const progress=$('#region-progress'),bar=$('#region-bar');
  progress.hidden=fraction===undefined;progress.classList.toggle('indeterminate',fraction===null);
  if(fraction==null){regionBar.set(0,{instant:true});bar.style.transform='';progress.removeAttribute('aria-valuenow');return;}
  regionBar.set(fraction);progress.setAttribute('aria-valuenow',String(Math.round(fraction*100)));
}
function libRow(group){
  const li=document.createElement('li'),code=document.createElement('span'),info=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('span'),actions=document.createElement('div');
  code.className='code';code.textContent=group.region==='core'?'Core':group.region;code.setAttribute('aria-hidden','true');
  name.textContent=regionName(group.region)==='CORE'?'Core catalog':regionName(group.region);
  const release=group.release&&group.release!=='import'?group.release.slice(0,8).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3'):'Imported';
  meta.textContent=`${group.files} ${group.files===1?'file':'files'} · ${formatBytes(group.bytes)} · ${release}${group.complete?'':' · incomplete'}`;
  info.className='lib-info';info.append(name,meta);actions.className='lib-actions';
  if(group.active){const pill=document.createElement('span');pill.className='tag tag-ok';pill.textContent='Active';actions.append(pill);}
  else if(group.install){const use=document.createElement('button');use.type='button';use.className='btn btn-secondary btn-small';use.textContent='Switch';use.onclick=()=>libraryJob(async signal=>{await activateDataset(group.key,{signal});return `${regionName(group.region)} is now active.`;});actions.append(use);}
  const remove=document.createElement('button');remove.type='button';remove.className='btn btn-ghost-danger btn-small';remove.textContent='Delete';remove.setAttribute('aria-label',`Delete ${name.textContent}`);
  remove.onclick=()=>{
    const consequence=group.active?(group.region==='core'?' Every library uses it, so recognition stops until you install a region again.':' It is the active library. Cadence switches to another installed region, or sets one up again if none is left.'):'';
    if(!confirm(`Delete ${name.textContent} (${formatBytes(group.bytes)})?${consequence}`))return;
    libraryJob(async signal=>{const {switched}=await deleteLibrary(group.key,{signal});
      await li.animate([{opacity:1},{opacity:0,transform:'translateX(-8px)'}],{duration:180,easing:'cubic-bezier(0.23, 1, 0.32, 1)',fill:'forwards'}).finished.catch(()=>{});
      return switched?`Deleted ${name.textContent}. ${regionName(switched.slice(0,2))} is now active.`:`Deleted ${name.textContent}.`;});
  };
  actions.append(remove);
  li.append(code,info,actions);li.dataset.key=group.key;if(group.active)li.dataset.active='';return li;
}
async function renderLibraries(){
  const status=$('#lib-status');
  try{
    savedModel().then(model=>{$('#lib-model').textContent=model?'Recognition model installed':'Recognition model not installed';},()=>{$('#lib-model').textContent='Recognition model unreadable';});
    navigator.storage?.estimate?.().then(({usage=0,quota=0})=>{
      if(!quota)return;
      $('#lib-usage').hidden=false;
      $('#lib-usage-bar').style.transform=`scaleX(${Math.min(1,usage/quota)})`;
      $('#lib-usage-text').textContent=`${formatBytes(usage)} used of ${formatBytes(quota)} available`;
    },()=>{});
    const {datasets,active}=await listDatasets(),list=$('#lib-list');
    const beforeRects=new Map();
    for(const li of list.children)if(li.dataset.key)beforeRects.set(li.dataset.key,li.getBoundingClientRect().top);
    const rows=datasets.map(libRow);
    if(beforeRects.size)for(const row of rows)if(!beforeRects.has(row.dataset.key))row.classList.add('enter');
    morphHeight(list,()=>{
      list.replaceChildren(...rows);
      if(!datasets.length){const li=document.createElement('li');li.className='empty';li.textContent='No libraries yet. Install a region below.';list.append(li);}
    });
    const afterRects=new Map();
    for(const row of rows)afterRects.set(row.dataset.key,row.getBoundingClientRect().top);
    for(const row of rows){
      const a=beforeRects.get(row.dataset.key),b=afterRects.get(row.dataset.key);
      if(a!==undefined&&Math.abs(a-b)>0.5)row.animate([{transform:`translateY(${a-b}px)`},{transform:'none'}],{duration:260,easing:'cubic-bezier(0.23, 1, 0.32, 1)'});
    }
    renderRegions(new Set(datasets.filter(group=>group.complete&&group.region!=='core').map(group=>group.region)));
    if(!status.dataset.keep)status.textContent=active.damaged?'The active library record is unreadable. Install or switch a region to repair it.':'';
    delete status.dataset.keep;libraryBusy();
  }catch(error){status.textContent=error.message;}
}
async function libraryJob(work){
  if(libraryTask||testRun)return;
  const status=$('#lib-status');
  if(isMutating()){status.textContent='Wait for the current library change to finish.';return;}
  libraryTask=new AbortController();libraryBusy();$('#region-cancel').hidden=false;const end=beginMutation();
  try{status.textContent=await work(libraryTask.signal)||'Done.';}
  catch(error){status.textContent=libraryTask.signal.aborted?'Cancelled. The active library is unchanged.':error.message;}
  finally{libraryTask=null;$('#region-cancel').hidden=true;setRegionProgress(undefined);status.dataset.keep='1';end();await renderLibraries();}
}
$('#region-cancel').onclick=()=>libraryTask?.abort();
$('#region-install').onclick=()=>libraryJob(async signal=>{
  const country=select.value,status=$('#lib-status');setRegionProgress(null);
  await installRegion({country,includeCore:true,limit:27,persistent,signal,onProgress:p=>{
    if(p.phase==='download'){setRegionProgress(p.total?p.loaded/p.total:0);status.textContent=`${formatBytes(p.loaded)} of ${formatBytes(p.total)} · file ${p.file} of ${p.files}`;}
    else if(p.phase==='activate'){setRegionProgress(1);status.textContent='Checking the downloaded files';}
    else status.textContent='Finding the latest release';
  }});
  return `${regionName(country)} is installed and active.`;
});
$('#reset-storage').onclick=()=>{
  if(!confirm('Erase all libraries and the recognition model? Cadence will set up again from the start.'))return;
  libraryJob(async()=>{
    writeReadyHint(globalThis.localStorage,false);
    if(!persistent)return 'Nothing is stored yet.';
    const root=await navigator.storage.getDirectory(),names=[];
    for await(const [name]of root.entries())names.push(name);
    for(const name of names)await root.removeEntry(name,{recursive:true});
    try{sessionStorage.removeItem('cadence-history');}catch{}
    return 'All data erased.';
  });
};

// Audio tester
const radio=name=>document.querySelector(`input[name="${name}"]:checked`).value;
function testBusy(busy){$('#test-run').disabled=busy||!testFile;$('#test-tab').disabled=busy;$('#test-cancel').hidden=!busy;libraryBusy();}
function chooseFile(file){testFile=file||null;$('#test-file-name').textContent=file?file.name:'Choose an audio file';$('#test-drop').toggleAttribute('data-filled',!!file);testBusy(!!testRun);}
$('#test-file').onchange=event=>chooseFile(event.target.files[0]);
const drop=$('#test-drop');
drop.addEventListener('dragover',event=>{event.preventDefault();drop.dataset.over='';});
drop.addEventListener('dragleave',()=>delete drop.dataset.over);
drop.addEventListener('drop',event=>{event.preventDefault();delete drop.dataset.over;const file=event.dataTransfer.files[0];if(file)chooseFile(file);});

const metric=(id,text)=>{$(`#m-${id}`).textContent=text;};
function revealInspector(){
  const body=$('#m-body'),empty=$('#m-empty');
  if(!body.hidden)return;
  morphHeight($('.inspector'),()=>{empty.hidden=true;body.hidden=false;});
  [...body.querySelectorAll('.metrics > div')].forEach((cell,i)=>cell.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:200,delay:i*18,easing:'cubic-bezier(0.23, 1, 0.32, 1)',fill:'backwards'}));
}
function inspect(result,{backend,library}){
  const labels={MATCH:'Match',NO_MATCH:'No match',NOT_MUSIC:'Not music',SILENCE:'Silence'};
  metric('status',labels[result.status]||result.status);
  const best=result.best||result.candidates?.[0];
  metric('match',best?`${best.metadata?.title||'Untitled'} · ${best.metadata?.artist||'Unknown artist'}`:'No candidate');
  metric('score',best?`${best.score.toFixed(2)} of ${result.threshold??15}`:'–');
  metric('offset',best?`${best.offset} s`:'–');
  metric('gate',result.gate?.enabled?`${result.gate.passed?'Passed':'Rejected'} · ${result.gate.maximum.toFixed(3)}`:'Off');
  metric('backend',backend||'Not run');
  metric('latency',Number.isFinite(result.processingMs)?`${Math.round(result.processingMs)} ms`:'–');
  metric('library',library);
  const candidates=(result.candidates||[]).slice(0,10).map(({score,offset,metadata})=>({title:metadata?.title,artist:metadata?.artist,score:Number(score.toFixed(4)),offset}));
  $('#m-candidates').textContent=candidates.length?JSON.stringify(candidates,null,2):'No candidates';
  revealInspector();
}
async function testSetup(signal){
  const model=await savedModel();if(!model)throw new Error('Install the recognition model first. Open Listen to set it up.');
  const state=await activeCorpus();signal.throwIfAborted();
  if(!state.complete)throw new Error('No complete library is active. Install a region first.');
  const gate=radio('gate')==='on',threshold=Number($('#threshold').value);
  if(!(threshold>0))throw new Error('Threshold must be a positive number.');
  const info={backend:null,library:`${state.index.country||'Imported'} · ${state.index.entries.length} files`};
  return {info,options:{library:model.library,configFile:model.config,corpus:state.corpus,mode:gate?'cpu-gated':'experimental',backend:radio('backend'),threshold,signal,onBackend:s=>{info.backend=s.active;}}};
}
async function testJob(work){
  if(testRun||libraryTask)return;
  if(isMutating()){$('#test-status').textContent='Wait for the library change to finish.';return;}
  testRun=new AbortController();testBusy(true);
  try{$('#test-status').textContent=await work(testRun.signal)||'';}
  catch(error){const text=testRun.signal.aborted?'Cancelled':error?.name==='NotAllowedError'?'Tab sharing was declined.':error.message;$('#test-status').textContent=text;if(!$('#m-body').hidden)metric('status',testRun.signal.aborted?'Cancelled':'Error');}
  finally{testRun.abort();testRun=null;testBusy(false);}
}
$('#test-cancel').onclick=()=>testRun?.abort();
$('#test-run').onclick=()=>testJob(async signal=>{
  const seconds=Number(radio('length')),{info,options}=await testSetup(signal);
  $('#test-status').textContent='Decoding audio';
  const input=await filePcm(testFile,seconds,0);
  try{
    signal.throwIfAborted();$('#test-status').textContent='Recognizing';
    const result=await recognizePcm(input.pcm,{...options,seconds,onProgress:e=>{$('#test-status').textContent=e.stage==='NNFP'?`Embedding frame ${e.frame} of ${e.frames}`:'Matching';}});
    inspect(result,info);return `${input.conversion} · first ${seconds} s`;
  }finally{input.pcm.fill(0);}
});
$('#test-tab').onclick=()=>testJob(async signal=>{
  const seconds=Number(radio('length')),gated=radio('gate')==='on';
  const prefixes=(gated?[5,8,12]:[3,5,8,12]).filter(n=>n<=seconds);
  let setup,latest=null;
  // Ask for the tab before any await so the browser keeps the click's user activation.
  const capture=captureAudio('tab',{seconds,prefixes,signal,
    onProgress:e=>{$('#test-status').textContent=`Listening to the tab · ${e.seconds.toFixed(1)} of ${e.total} s`;},
    onPrefix:async(pcm,duration)=>{const {info,options}=await setup;latest=await recognizePcm(pcm,{...options,seconds:duration});inspect(latest,info);return latest.status==='MATCH';}});
  capture.catch(()=>{});setup=testSetup(signal);setup.catch(()=>testRun?.abort());
  await setup;await capture;
  if(!latest)throw new Error('Not enough tab audio was captured.');
  return latest.status==='MATCH'?'Found a match in the tab':'No match in the tab audio';
});

// Sliding clip-path thumbs for Audio tester radio pills + smooth Candidates accordion.
const pillPlacers=[...document.querySelectorAll('.pills')].map(group=>{
  const place=segmentedThumb(group,()=>group.querySelector('input:checked')?.closest('label'));
  group.addEventListener('change',()=>place(true));
  return place;
});
const placePills=(animate=false)=>requestAnimationFrame(()=>pillPlacers.forEach(place=>place(animate)));
animateDetails($('.raw'));

onMutationChange(()=>{libraryBusy();if(!libraryTask)renderLibraries();});
window.addEventListener('cadence:leave-debug',()=>testRun?.abort());
window.addEventListener('hashchange',()=>{if(/^#\/?debug/i.test(location.hash)){renderLibraries();placePills(false);}});
window.addEventListener('pagehide',()=>{testRun?.abort();libraryTask?.abort();});
if(/^#\/?debug/i.test(location.hash)){renderLibraries();placePills(false);}
testBusy(false);
// Install: Chromium offers a prompt event; iOS Safari only installs through the Share sheet.
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
let installPrompt=null;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;$('#install').hidden=false;});
window.addEventListener('appinstalled',()=>{installPrompt=null;$('#install').hidden=true;});
$('#install').onclick=async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice.catch(()=>{});installPrompt=null;$('#install').hidden=true;};
const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
$('#ios-hint').hidden=standalone||!ios;
if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
