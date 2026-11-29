import {activeCorpus} from './active-corpus.mjs';
import {saveModel} from './model-cache.mjs';
import {recognizePcm} from './recognize.mjs';
import {captureAudio} from './capture.mjs';
import {ensureModel,installRegion,regionSize} from './datasets.mjs';
import {viewForHash,routeTransition,resultCard,addHistory,formatBytes,detectRegion,regionName,readReadyHint,writeReadyHint,setupPresentation,relativeTime,listenPrefixes,listenOutcome} from './cadence-state.mjs';
import {progressBar,morphHeight,swapText,animateDetails,segmentedNav,setupTips} from './ui.mjs';
import {createOrb,resolveOrbStyle} from './orb.mjs';
import {beginMutation,isMutating,onMutationChange} from './mutation.mjs';

const $=selector=>document.querySelector(selector);
const listen=$('#listen'),listenStatus=$('#listen-status'),listenHint=$('#listen-hint'),announcer=$('#announce');
const simpleView=$('#simple-view'),prepEl=$('#prep');
const HISTORY='cadence-history',persistent=!!navigator.storage?.getDirectory,SECONDS=12;
const EASE='cubic-bezier(0.23, 1, 0.32, 1)',MORPH='cubic-bezier(0.32, 0.72, 0, 1)';
let prepared=null,preparing=null,forceInstall=false,run=null,history=[],currentView=null,readyRegion='',listenStart=0;
const prepBar=progressBar($('#prep-bar'));
const placeNav=segmentedNav($('.segmented'));
const orb=createOrb($('#orb-canvas'));
const hint=readReadyHint(globalThis.localStorage);
try{history=JSON.parse(sessionStorage.getItem(HISTORY)||'[]');if(!Array.isArray(history))history=[];}catch{history=[];}
const announce=text=>{announcer.textContent='';requestAnimationFrame(()=>{announcer.textContent=text;});};

window.addEventListener('cadence:orb-style',event=>{orb.setStyle(resolveOrbStyle(event.detail));});

function clearHint(){listenHint.hidden=true;listenHint.replaceChildren();}
function showLibraryHint(){
  const name=readyRegion?regionName(readyRegion):'';
  listenHint.replaceChildren(
    document.createTextNode(name?`Not in the ${name} library? `:'Not found here? '),
    Object.assign(document.createElement('a'),{href:'#debug',textContent:'Try another library'}),
  );
  listenHint.hidden=false;
}

function route(){
  const view=viewForHash(location.hash),transition=routeTransition(currentView,view);
  if(transition.abortSimple)cancelListen();
  if(transition.abortDebug)window.dispatchEvent(new Event('cadence:leave-debug'));
  simpleView.hidden=view!=='simple';$('#debug-view').hidden=view!=='debug';
  orb.setActive(view==='simple');
  if(transition.changed&&currentView)window.scrollTo({top:0,behavior:'instant'});
  for(const [id,name]of [['#nav-simple','simple'],['#nav-debug','debug']]){if(view===name)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current');}
  placeNav(currentView!==null);
  currentView=view;
  if(transition.focus)$(view==='simple'?'#simple-heading':'#debug-heading').focus({preventScroll:true});
  if(view==='simple'&&!prepared)prepare();
}

function setPrep(phase,title,detail,fraction=null,meta='',{progressLabel='',showProgress=true,showLibrary=false}={}){
  const view=setupPresentation(phase,hint);
  if(!view.showCard){prepEl.hidden=true;delete simpleView.dataset.setup;return;}
  simpleView.dataset.setup='true';
  listenStatus.textContent=view.status;clearHint();
  morphHeight(prepEl,()=>{
    prepEl.hidden=false;
    $('#prep-title').textContent=title;$('#prep-detail').textContent=detail;$('#prep-meta').textContent=meta;
    $('#prep-library').hidden=!showLibrary;
    $('#prep-progress-wrap').hidden=!showProgress;
    if(progressLabel)$('#prep-progress-label').textContent=progressLabel;
  });
  const progress=$('#prep-progress'),bar=$('#prep-bar'),pct=$('#prep-pct');
  progress.classList.toggle('indeterminate',fraction===null);
  if(fraction===null){prepBar.set(0,{instant:true});bar.style.transform='';pct.textContent='';progress.removeAttribute('aria-valuenow');return;}
  const value=Math.max(0,Math.min(1,fraction));prepBar.set(value);
  const whole=Math.round(value*100);pct.textContent=`${whole}%`;
  progress.setAttribute('aria-valuenow',String(whole));
}
function lockListen(phase){
  const view=setupPresentation(phase,hint);
  listen.disabled=true;listen.dataset.state='locked';orb.setState('locked');
  $('#ready-extras').hidden=true;listenStatus.textContent=view.status;clearHint();
}
function setReady(state){
  const fromSetup=simpleView.dataset.setup==='true'&&!prepEl.hidden;
  readyRegion=state.index.country||'';
  writeReadyHint(globalThis.localStorage,true);
  if(!fromSetup){
    prepEl.hidden=true;delete simpleView.dataset.setup;listen.disabled=false;$('#ready-extras').hidden=false;
    setListen('idle','Tap to identify music offline');
    return;
  }
  const micBefore=listen.getBoundingClientRect();
  prepEl.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-8px) scale(0.98)'}],{duration:220,easing:MORPH,fill:'forwards'}).finished.then(()=>{
    prepEl.getAnimations().forEach(a=>a.cancel());
    prepEl.hidden=true;delete simpleView.dataset.setup;listen.disabled=false;$('#ready-extras').hidden=false;
    setListen('idle','Tap to identify music offline');
    const micAfter=listen.getBoundingClientRect(),scale=micBefore.width/micAfter.width;
    const dx=micBefore.left+micBefore.width/2-(micAfter.left+micAfter.width/2),dy=micBefore.top+micBefore.height/2-(micAfter.top+micAfter.height/2);
    listen.animate([{transform:`translate(${dx}px,${dy}px) scale(${scale})`},{transform:'none'}],{duration:480,easing:MORPH});
    listenStatus.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:320,delay:100,easing:EASE,fill:'backwards'});
    $('#ready-extras').animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:340,delay:170,easing:EASE,fill:'backwards'});
  },()=>{});
}
function showModelPicker(title,detail){
  $('#model-drop').hidden=false;$('#prep-start').hidden=true;
  setPrep('pick-model',title,detail,0,'',{showProgress:false,showLibrary:false});
}

async function prepare(){
  if(preparing)return preparing;
  lockListen('checking');$('#model-drop').hidden=true;$('#prep-retry').hidden=true;$('#prep-start').hidden=true;
  if(isMutating()){lockListen('updating');return;}
  let stage='model';
  preparing=(async()=>{
    try{
      const model=await ensureModel({persistent,onProgress:({loaded,total})=>setPrep('download-model','Getting ready','Preparing audio recognition on this device.',loaded/total,`${formatBytes(loaded)} of ${formatBytes(total)}`,{progressLabel:'Preparing…',showProgress:true,showLibrary:false})});
      if(!model){writeReadyHint(globalThis.localStorage,false);showModelPicker('Add the model files','Cadence needs these two files once.');return;}
      stage='corpus';
      let state=await activeCorpus();
      if(!state.index||forceInstall){
        writeReadyHint(globalThis.localStorage,false);
        if(!navigator.onLine)throw new Error('Connect to the internet once to download the song library.');
        const region=detectRegion(),name=regionName(region);
        $('#prep-code').textContent=region;$('#prep-library-name').textContent=`${name} library`;
        if(!forceInstall)await confirmLibrary(region,name);
        setPrep('download-library','Downloading library','Saved on this device once so Cadence can identify songs offline.',null,'',{progressLabel:'Finding the latest release…',showProgress:true,showLibrary:true});
        const end=beginMutation();
        try{
          await installRegion({country:region,includeCore:true,limit:27,persistent,onProgress:p=>{
            if(p.phase==='manifest')setPrep('download-library','Downloading library','Saved on this device once so Cadence can identify songs offline.',null,'',{progressLabel:'Finding the latest release…',showProgress:true,showLibrary:true});
            else if(p.phase==='activate')setPrep('download-library','Downloading library','Saved on this device once so Cadence can identify songs offline.',1,'Checking the downloaded files',{progressLabel:'Finishing up…',showProgress:true,showLibrary:true});
            else setPrep('download-library','Downloading library','Saved on this device once so Cadence can identify songs offline.',p.total?p.loaded/p.total:0,`${formatBytes(p.loaded)} of ${formatBytes(p.total)} · file ${p.file} of ${p.files}`,{progressLabel:'Downloading…',showProgress:true,showLibrary:true});
          }});
        }finally{end();}
        forceInstall=false;state=await activeCorpus();
      }
      if(!state.complete){forceInstall=true;writeReadyHint(globalThis.localStorage,false);throw new Error('The song library on this device is incomplete. Try again to reinstall it.');}
      if(isMutating())return;
      prepared={library:model.library,configFile:model.config,corpus:state.corpus};setReady(state);
    }catch(error){
      writeReadyHint(globalThis.localStorage,false);
      if(stage==='model')showModelPicker('Add the model files',`The saved model could not be used: ${error.message}`);
      else setPrep('error','Setup paused',error.message,0,'',{showProgress:false,showLibrary:false});
      $('#prep-start').hidden=true;$('#prep-retry').hidden=false;listenStatus.textContent='Not ready yet';announce(`Setup paused. ${error.message}`);
    }finally{preparing=null;}
  })();
  return preparing;
}
// The library is hundreds of megabytes, so it waits for an explicit tap after showing its size.
let startLibrary=null;
async function confirmLibrary(region,name){
  const sizeEl=$('#prep-library-size');
  sizeEl.textContent='';sizeEl.dataset.loading='true';
  $('#prep-start').hidden=false;
  setPrep('confirm-library','One-time download','Saved on this device once so Cadence can identify songs offline.',0,'',{showProgress:false,showLibrary:true});
  regionSize({country:region}).then(bytes=>{
    delete sizeEl.dataset.loading;
    sizeEl.textContent=formatBytes(bytes);
    sizeEl.animate([{opacity:0,transform:'translateY(2px)'},{opacity:1,transform:'none'}],{duration:240,easing:EASE});
  },()=>{delete sizeEl.dataset.loading;});
  await new Promise(resolve=>{startLibrary=resolve;});
  morphHeight(prepEl,()=>{$('#prep-start').hidden=true;$('#prep-progress-wrap').hidden=false;});
  $('#prep-progress-wrap').animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:260,easing:EASE});
}
// Warm microphone permission during setup's user gesture so tapping the mic later starts listening immediately.
function preflightMicrophone(){
  if(!navigator.mediaDevices?.getUserMedia)return;
  navigator.mediaDevices.getUserMedia({audio:true}).then(stream=>{stream.getTracks().forEach(track=>track.stop());},()=>{});
}
$('#prep-start').onclick=()=>{preflightMicrophone();const go=startLibrary;startLibrary=null;go?.();};
$('#prep-retry').onclick=()=>prepare();
$('#model-files').onchange=async event=>{
  const files=[...event.target.files],library=files.find(file=>file.name.endsWith('.so')),config=files.find(file=>!file.name.endsWith('.so'));
  event.target.value='';
  if(!library||!config){showModelPicker('Add the model files','Select both files at once: the .so library and v3_config_tah.');return;}
  try{$('#model-drop').hidden=true;setPrep('download-model','Checking the model','Verifying the files',null,'',{progressLabel:'Checking…',showProgress:true,showLibrary:false});await saveModel(library,config,persistent);prepare();}
  catch(error){showModelPicker('These files did not match',error.message);announce(`These files did not match. ${error.message}`);}
};
onMutationChange(mutating=>{
  if(mutating){prepared=null;readyRegion='';cancelListen();lockListen('updating');return;}
  if(currentView==='simple'&&!preparing)prepare();
});

// The orb progress follows the capture clock every frame rather than jumping with each audio chunk.
let arcFrame=0,arcFinish=null;
function animateProgress(now){
  arcFrame=0;if(!run||!listenStart)return;
  const fraction=(now-listenStart)/(SECONDS*1000);orb.setProgress(fraction);
  if(fraction>=1&&listen.dataset.state==='listening')setListen('checking','Matching…');
  if(fraction<1)arcFrame=requestAnimationFrame(animateProgress);
}
function finishProgress(){
  cancelAnimationFrame(arcFrame);arcFrame=0;
  return orb.finishProgress();
}
function setListen(state,text){
  listen.dataset.state=state;swapText(listenStatus,text);
  listen.setAttribute('aria-label',state==='idle'?'Identify a song':'Stop listening');
  orb.setState(state);
  if(state==='idle'){listenStart=0;cancelAnimationFrame(arcFrame);arcFrame=0;}
}

// Live ranking: batched read/write FLIP so reorders mid-flight retarget cleanly with zero layout thrash.
const boardWrap=$('#board-wrap'),boardList=$('#board'),boardRows=new Map();
function tweenNumber(li,target){
  const from=li._shown??0,start=performance.now(),out=li.querySelector('.pct');cancelAnimationFrame(li._raf);
  if(Math.abs(from-target)<0.05){li._shown=target;out.textContent=`${target}%`;return;}
  const ease=t=>t<0.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
  const tick=now=>{const t=Math.min(1,(now-start)/480),v=from+(target-from)*ease(t);li._shown=v;out.textContent=`${t<1?Math.round(v):target}%`;if(t<1)li._raf=requestAnimationFrame(tick);else li._shown=target;};
  li._raf=requestAnimationFrame(tick);
}
function boardRow(row){
  const li=document.createElement('li'),rank=document.createElement('span'),who=document.createElement('span'),title=document.createElement('strong'),pct=document.createElement('span'),meter=document.createElement('span');
  rank.className='rank';who.className='who';pct.className='pct';meter.className='meter';meter.append(document.createElement('i'));
  title.textContent=row.title;who.append(title,` · `);const artist=document.createElement('span');artist.textContent=row.artist;who.append(artist);who.title=`${row.title} · ${row.artist}`;
  li.append(rank,who,pct,meter);return li;
}
function clearBoardNow(){
  cancelMorph();
  for(const li of boardRows.values())cancelAnimationFrame(li._raf);
  boardRows.clear();boardList.replaceChildren();boardWrap.hidden=true;boardWrap.dataset.state='live';$('#board-title').textContent='Closest matches';
}
function resetBoard({fade=false}={}){
  if(!fade||boardWrap.hidden){clearBoardNow();return;}
  boardWrap.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-4px)'}],{duration:160,easing:EASE}).finished.then(clearBoardNow,clearBoardNow);
}
function renderBoard(board){
  if(!board.length&&!boardRows.size)return;
  boardWrap.hidden=false;
  // 1. Batched reads: measure all existing rows before mutating.
  const before=new Map(),listTop=boardList.getBoundingClientRect().top;
  for(const [id,li] of boardRows)before.set(id,li.getBoundingClientRect());
  // 2. Cancel existing animations together, then apply DOM mutations.
  for(const li of boardRows.values())li.getAnimations().forEach(a=>a.cancel());
  const keep=new Set(board.map(row=>row.id));
  for(const [id,li] of boardRows){
    if(keep.has(id))continue;boardRows.delete(id);cancelAnimationFrame(li._raf);
    const rect=before.get(id);li.classList.add('leaving');Object.assign(li.style,{top:`${rect.top-listTop}px`,left:'0',right:'0'});
    li.animate([{opacity:1},{opacity:0}],{duration:180,easing:EASE,fill:'forwards'}).finished.then(()=>li.remove(),()=>{});
  }
  board.forEach((row,i)=>{
    let li=boardRows.get(row.id);if(!li){li=boardRow(row);boardRows.set(row.id,li);}
    li.querySelector('.rank').textContent=String(i+1);li.setAttribute('aria-label',`${i+1}. ${row.title} by ${row.artist}, ${row.share}% of votes`);
    boardList.insertBefore(li,boardList.querySelector('li.leaving'));
    li.querySelector('.meter i').style.transform=`scaleX(${row.share/100})`;tweenNumber(li,row.share);
  });
  // 3. Batched reads of destination rects, then start FLIP animations together.
  const after=new Map();
  for(const [id,li] of boardRows)after.set(id,li.getBoundingClientRect());
  for(const [id,li] of boardRows){
    const a=before.get(id),b=after.get(id);
    if(!a)li.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:240,easing:EASE});
    else if(Math.abs(a.top-b.top)>0.5)li.animate([{transform:`translateY(${a.top-b.top}px)`},{transform:'none'}],{duration:280,easing:EASE});
  }
}

// The leader row becomes the result card: its title and artist fly to the card header, the other rows recede,
// the card grows out of the board's outline with clip-path, then the details arrive.
let morph=null;
function cancelMorph(){
  if(!morph)return;const m=morph;morph=null;
  m.anims.forEach(a=>a.cancel());m.cleanup();
}
function morphIntoCard(fill,onSettled){
  const el=$('#result-card'),leader=boardList.querySelector('li:not(.leaving)');
  cancelMorph();
  if(boardWrap.hidden||!leader){boardWrap.hidden=true;el.hidden=true;void el.offsetWidth;fill();el.hidden=false;
    const a1=el.animate([{opacity:0,transform:'translateY(10px) scale(0.985)'},{opacity:1,transform:'none'}],{duration:340,easing:MORPH});
    const spin=el.querySelector('.emblem svg')?.animate([{transform:'rotate(-120deg)'},{transform:'none'}],{duration:1200,easing:MORPH});
    const anims=[a1,...(spin?[spin]:[])];
    const current=morph={anims,cleanup:()=>{}};
    a1.finished.then(()=>{if(morph===current)onSettled?.();},()=>{});
    return;}
  const B=boardWrap.getBoundingClientRect(),T0=leader.querySelector('.who strong').getBoundingClientRect(),A0=leader.querySelector('.who > span').getBoundingClientRect();
  const below=$('#history-wrap'),belowTop=below.getBoundingClientRect().top;
  fill();el.classList.add('morph');el.hidden=false;
  Object.assign(boardWrap.style,{position:'fixed',top:`${B.top}px`,left:`${B.left}px`,width:`${B.width}px`,margin:'0',zIndex:'2',pointerEvents:'none'});
  const C=el.getBoundingClientRect(),title=$('#result-title'),artist=$('#result-artist'),T1=title.getBoundingClientRect(),A1=artist.getBoundingClientRect();
  const fly=(node,from,to)=>{const k=from.height/to.height;return node.animate([{transform:`translate(${from.left-to.left}px,${from.top-to.top}px) scale(${k})`},{transform:'none'}],{duration:440,easing:MORPH});};
  const anims=[];
  const r=parseFloat(getComputedStyle(el).borderTopLeftRadius)||16;
  anims.push(el.animate([{clipPath:`inset(${B.top-C.top}px ${C.right-B.right}px ${C.bottom-B.bottom}px ${B.left-C.left}px round ${r}px)`},{clipPath:`inset(0 0 0 0 round ${r}px)`}],{duration:440,easing:MORPH}));
  title.style.transformOrigin=artist.style.transformOrigin='0 0';
  anims.push(fly(title,T0,T1),fly(artist,A0,A1));
  leader.querySelector('.who').style.opacity='0';
  anims.push(leader.animate([{opacity:1},{opacity:0}],{duration:180,easing:EASE,fill:'forwards'}));
  [...boardList.children].filter(li=>li!==leader).forEach((li,i)=>anims.push(li.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(12px)'}],{duration:220,delay:[0,25,45,60,70,80,85,90][i]??90,easing:EASE,fill:'forwards'})));
  anims.push(boardWrap.animate([{opacity:1},{opacity:0}],{duration:240,delay:70,easing:EASE,fill:'forwards'}));
  [el.querySelector('.emblem'),$('#result-album'),$('#result-segment'),el.querySelector('.tags'),$('#result-link')].forEach((node,i)=>anims.push(node.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:260,delay:[160,210,235,260,285][i],easing:EASE,fill:'backwards'})));
  const shift=belowTop-below.getBoundingClientRect().top;
  if(!below.hidden&&Math.abs(shift)>0.5)anims.push(below.animate([{transform:`translateY(${shift}px)`},{transform:'none'}],{duration:440,easing:MORPH}));
  const spin=el.querySelector('.emblem svg')?.animate([{transform:'rotate(-120deg)'},{transform:'none'}],{duration:1200,delay:180,easing:MORPH,fill:'backwards'});
  const settleAnims=[...anims];
  if(spin)anims.push(spin);
  const cleanup=()=>{boardWrap.hidden=true;boardWrap.removeAttribute('style');leader.querySelector('.who').style.opacity='';el.classList.remove('morph');title.style.transformOrigin=artist.style.transformOrigin='';};
  const current=morph={anims,cleanup};
  Promise.all(settleAnims.map(a=>a.finished)).then(()=>{if(morph!==current)return;cleanup();onSettled?.();},()=>{});
  Promise.all(anims.map(a=>a.finished)).then(()=>{if(morph!==current)return;morph=null;anims.forEach(a=>a.cancel());},()=>{});
}
function showResult(card){
  const el=$('#result-card');
  const before=history[0]?.at;
  history=addHistory(history,card);try{sessionStorage.setItem(HISTORY,JSON.stringify(history));}catch{}
  morphIntoCard(()=>{
    $('#result-title').textContent=card.title;$('#result-artist').textContent=card.artist;
    $('#result-album').textContent=card.album;$('#result-album').hidden=!card.album;
    const tag=$('#result-confidence');tag.textContent=card.label;tag.className=card.kind==='best'?'tag tag-quiet':'tag tag-ok';
    $('#result-speed').textContent=card.identified;$('#result-speed').hidden=!card.identified;
    $('#result-segment').textContent=card.segment;$('#result-segment').hidden=!card.segment;
    const query=[card.title,card.artist].filter(Boolean).join(' ');
    const ytm=$('#result-ytm');ytm.href=card.link||`https://music.youtube.com/search?q=${encodeURIComponent(query)}`;ytm.setAttribute('aria-label',`Open ${card.title} in YT Music`);
    const spotify=$('#result-spotify');spotify.href=`https://open.spotify.com/search/${encodeURIComponent(query)}`;spotify.setAttribute('aria-label',`Search ${card.title} on Spotify`);
    renderHistory(history[0]?.at!==before);
  },()=>{
    const r=el.getBoundingClientRect();
    if(r.top<0||r.bottom>innerHeight)el.scrollIntoView({behavior:'smooth',block:'nearest'});
  });
}
function renderHistory(fresh=false){
  $('#history-wrap').hidden=!history.length;
  const now=Date.now();
  $('#history').replaceChildren(...history.map((item,i)=>{
    const li=document.createElement('li'),text=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('span'),time=document.createElement('time');
    if(fresh&&i===0)li.className='enter';
    title.textContent=item.title;sub.textContent=item.artist;text.className='h-text';text.append(title,sub);
    time.dateTime=new Date(item.at).toISOString();time.textContent=relativeTime(item.at,now);time.title=new Date(item.at).toLocaleString();
    li.append(text,time);
    if(item.link){const a=document.createElement('a');a.className='h-play';a.href=item.link;a.target='_blank';a.rel='noreferrer';a.setAttribute('aria-label',`Play ${item.title} in YouTube Music`);
      a.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';li.append(a);}
    return li;
  }));
}
setInterval(()=>{if(history.length&&!document.hidden)renderHistory();},60000);

function cancelListen(){
  if(!run)return;
  run.abort();run=null;arcFinish=null;resetBoard({fade:true});clearHint();
  if(prepared)setListen('idle','Tap to identify music offline');
}
listen.onclick=()=>{
  if(run){cancelListen();return;}
  if(!prepared||listen.disabled||isMutating())return;
  const controller=new AbortController(),options=prepared,live=()=>run===controller&&!controller.signal.aborted;let capture;
  const plan=listenPrefixes((pcm,extra)=>recognizePcm(pcm,{library:options.library,configFile:options.configFile,corpus:options.corpus,backend:'auto',signal:controller.signal,...extra}),{threshold:15,seconds:SECONDS,onBoard:(board,{accepted})=>{
    if(!live())return;renderBoard(board);
    if(accepted){orb.setLevel(0);arcFinish=finishProgress();setListen('found','Found it');}
  }});
  run=controller;arcFinish=null;resetBoard();clearHint();$('#result-card').hidden=true;
  try{
    // captureAudio requests permission synchronously, inside this click's user activation.
    capture=captureAudio('microphone',{seconds:SECONDS,prefixes:plan.prefixes,signal:controller.signal,
      onProgress:event=>{
        if(!live())return;
        orb.setLevel(Math.min(1,(event.level||0)*5));
        if(!listenStart){listenStart=performance.now()-(event.seconds||0)*1000;setListen('listening','Listening');arcFrame=requestAnimationFrame(animateProgress);}
      },
      onPrefix:plan.onPrefix});
  }catch(error){run=null;setListen('idle',error.message);return;}
  setListen('requesting','Allow microphone access');
  capture.then(async()=>{
    if(!live())return;
    if(arcFinish)await arcFinish;
    if(!live())return;
    const card=resultCard(listenOutcome(plan.state,{threshold:15}));
    if(card){
      run=null;setListen('idle','Tap to identify music offline');announce(card.kind==='best'?`Best match: ${card.title} by ${card.artist}.`:`Found ${card.title} by ${card.artist}.`);
      showResult(card);
    }else{
      const notMusic=plan.state.last?.status==='NOT_MUSIC'&&!plan.state.board.length;
      const text=notMusic?'No music heard. Move closer to the sound.':'No match found.';
      if(boardRows.size){boardWrap.dataset.state='none';swapText($('#board-title'),'Closest guesses');}
      setListen('idle',text);if(!notMusic)showLibraryHint();announce(text);
    }
  },error=>{
    if(!live())return;
    const text=error?.name==='NotAllowedError'?'Microphone access is off. Allow it in browser settings.':error?.message||'Something went wrong. Tap to try again.';
    setListen('idle',text);announce(text);
  }).finally(()=>{if(run===controller){run=null;orb.setLevel(0);}});
};

window.addEventListener('hashchange',route);
window.addEventListener('pagehide',cancelListen);
animateDetails($('.how'));
setupTips();renderHistory();route();
