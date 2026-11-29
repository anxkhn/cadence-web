export function viewForHash(hash=''){return /^#\/?debug(?:[/?].*)?$/i.test(hash)?'debug':'simple';}

export function routeTransition(previous,next){
  return {changed:previous!==next,abortSimple:previous==='simple'&&next!=='simple',abortDebug:previous==='debug'&&next!=='debug',focus:previous!==null&&previous!==next};
}

export function resultCard(result){
  if(result?.status!=='MATCH'||!result.best)return null;
  const meta=result.best.metadata||{},title=meta.title||'Untitled track',artist=meta.artist||'Unknown artist';
  const year=Number.isInteger(meta.year)&&meta.year>1800&&meta.year<3000?String(meta.year):'';
  const album=[meta.album,year].filter(Boolean).join(' · ');
  const query=[meta.title,meta.artist].filter(Boolean).join(' ');
  const length=result.acceptedSeconds??result.seconds;
  const best=result.kind==='best';
  return {kind:best?'best':'match',label:best?`Best match · ${result.share}%`:`${confidencePercent(result.best.score,result.threshold)}% confidence`,title,artist,album,identified:identifiedIn(result.acceptedSeconds),segment:matchedSegment(result.best.offset,length),confidence:confidencePercent(result.best.score,result.threshold),score:result.best.score,link:/^[A-Za-z0-9_-]{11}$/.test(meta.id1||'')?`https://music.youtube.com/watch?v=${meta.id1}`:query?`https://music.youtube.com/search?q=${encodeURIComponent(query)}`:null};
}

// How far the best score cleared the threshold: 75% at the threshold, 94% at twice it, never 100%.
export function confidencePercent(score,threshold=15){
  if(!Number.isFinite(score)||!(score>0))return 0;
  const ratio=threshold>0?score/threshold:2;
  return Math.max(1,Math.min(99,Math.round(100*(1-Math.exp(-1.4*ratio)))));
}

// Like the shipped app: first check at 5 s, then every second to 12 s, cumulative from the start, music gate on every probe.
export const LISTEN=Object.freeze({first:5,last:12,minConfidence:85,minMargin:5,minShare:80,threshold:15,size:8});
export function listenSchedule(seconds=LISTEN.last){const out=[];for(let n=LISTEN.first;n<=Math.min(seconds,LISTEN.last);n++)out.push(n);return out;}
const trackKey=item=>{const meta=item.metadata||{};return meta.id1||(item.shard!=null&&item.referenceIndex!=null?`${item.shard}/${item.referenceIndex}`:`${meta.title||''}\u0000${meta.artist||''}`);};
// Top tracks of one probe, one row per track, ranked by score.
export function leaderboard(result,{threshold=LISTEN.threshold,size=LISTEN.size,seconds=result?.seconds}={}){
  const seen=new Set(),rows=[];
  for(const item of [...(result?.candidates||[])].sort((a,b)=>b.score-a.score)){
    if(!Number.isFinite(item?.score))continue;
    const id=trackKey(item);if(seen.has(id))continue;seen.add(id);
    const meta=item.metadata||{};
    rows.push({id,title:meta.title||'Untitled track',artist:meta.artist||'Unknown artist',score:item.score,confidence:confidencePercent(item.score,threshold),offset:item.offset,seconds,candidate:item});
    if(rows.length===size)break;
  }
  // Share of evidence across the visible rows, like votes, so runners-up stay visible and move.
  const weights=rows.map(row=>Math.exp((row.score-(rows[0]?.score??0))/10)),total=weights.reduce((a,b)=>a+b,0)||1;
  rows.forEach((row,i)=>{row.share=Math.max(1,Math.round(100*weights[i]/total));});
  return rows;
}
// The leader wins early when confident and clearly ahead, or when it holds most of the votes against real rivals.
export function leaderAccepts(board,rule=LISTEN){
  const [leader,runnerUp]=board||[];
  if(!leader||!Number.isFinite(leader.score))return false;
  if(leader.confidence>=rule.minConfidence&&leader.score-(runnerUp?.score??0)>=rule.minMargin)return true;
  return !!runnerUp&&leader.score>0&&leader.share>=rule.minShare;
}
// When listening ends without an early stop, the top-ranked track is the answer.
export function bestMatch(board){
  const [leader]=board||[];
  return !!leader&&Number.isFinite(leader.score);
}
export function listenOutcome(state,{threshold=LISTEN.threshold}={}){
  if(state?.winner)return state.winner;
  if(!bestMatch(state?.board))return null;
  const leader=state.board[0];
  return {...state.last,status:'MATCH',kind:'best',share:leader.share,best:leader.candidate,threshold,seconds:state.seconds};
}
export function listenPrefixes(recognize,{threshold=LISTEN.threshold,seconds=LISTEN.last,onBoard=()=>{}}={}){
  const state={winner:null,last:null,board:[],seconds:0};
  const prefixes=listenSchedule(seconds);
  const onPrefix=async(pcm,duration)=>{
    if(state.winner)return true;
    const result=await recognize(pcm,{mode:'cpu-gated',seconds:duration,threshold});
    state.last=result;state.seconds=duration;
    if(result?.candidates?.length)state.board=leaderboard(result,{threshold,seconds:duration});
    const accepted=leaderAccepts(state.board);
    if(accepted)state.winner={...result,status:'MATCH',best:state.board[0].candidate,threshold,acceptedSeconds:duration};
    onBoard(state.board,{seconds:duration,accepted,result});
    return accepted;
  };
  return {state,prefixes,onPrefix};
}

export function formatClock(seconds){const s=Math.max(0,Math.round(seconds));return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
// Model frames are one second apart, so a candidate offset is the song position in seconds.
export function matchedSegment(offset,length){
  if(!Number.isFinite(offset)||!(length>0))return '';
  const start=Math.max(0,offset);
  return `Matched ${formatClock(start)}-${formatClock(start+length)} of the song`;
}
export function identifiedIn(seconds){return seconds===LISTEN.first?`Identified in ${seconds} s`:'';}

export function addHistory(list,card,now=Date.now(),limit=20){
  if(!card)return list;
  const rest=list.filter(item=>!(item.title===card.title&&item.artist===card.artist));
  return [{title:card.title,artist:card.artist,album:card.album,link:card.link,at:now},...rest].slice(0,limit);
}

export function formatBytes(bytes){
  if(!Number.isFinite(bytes)||bytes<0)return '';
  return bytes>=1024**3?`${(bytes/1024**3).toFixed(2)} GB`:bytes>=1024**2?`${(bytes/1024**2).toFixed(1)} MB`:`${Math.max(1,Math.round(bytes/1024))} KB`;
}

export const SUPPORTED_REGIONS=Object.freeze(['AR','AU','BR','CA','CH','DE','ES','FR','GB','IE','IN','IT','JP','MX','NL','RU','US']);
const REGION_NAMES=Object.freeze({
  AR:'Argentina',AU:'Australia',BR:'Brazil',CA:'Canada',CH:'Switzerland',DE:'Germany',ES:'Spain',FR:'France',
  GB:'United Kingdom',IE:'Ireland',IN:'India',IT:'Italy',JP:'Japan',MX:'Mexico',NL:'Netherlands',RU:'Russia',US:'United States',
});
const TZ_TO_REGION=Object.freeze({
  'Asia/Kolkata':'IN','Asia/Calcutta':'IN',
  'Europe/London':'GB','Europe/Belfast':'GB','GB':'GB','GB-Eire':'GB',
  'Europe/Dublin':'IE','Eire':'IE',
  'Europe/Berlin':'DE','Europe/Busingen':'DE',
  'Europe/Paris':'FR',
  'Europe/Madrid':'ES','Atlantic/Canary':'ES','Africa/Ceuta':'ES',
  'Europe/Rome':'IT',
  'Europe/Amsterdam':'NL',
  'Europe/Zurich':'CH',
  'Asia/Tokyo':'JP','Japan':'JP',
  'Europe/Moscow':'RU','Europe/Kaliningrad':'RU','Europe/Samara':'RU','Europe/Volgograd':'RU','Europe/Astrakhan':'RU','Europe/Saratov':'RU','Europe/Ulyanovsk':'RU','Europe/Kirov':'RU',
  'Asia/Yekaterinburg':'RU','Asia/Omsk':'RU','Asia/Novosibirsk':'RU','Asia/Barnaul':'RU','Asia/Tomsk':'RU','Asia/Novokuznetsk':'RU','Asia/Krasnoyarsk':'RU','Asia/Irkutsk':'RU','Asia/Chita':'RU','Asia/Yakutsk':'RU','Asia/Khandyga':'RU','Asia/Vladivostok':'RU','Asia/Ust-Nera':'RU','Asia/Magadan':'RU','Asia/Sakhalin':'RU','Asia/Srednekolymsk':'RU','Asia/Kamchatka':'RU','Asia/Anadyr':'RU','W-SU':'RU',
  'America/Sao_Paulo':'BR','America/Fortaleza':'BR','America/Recife':'BR','America/Bahia':'BR','America/Belem':'BR','America/Manaus':'BR','America/Cuiaba':'BR','America/Porto_Velho':'BR','America/Rio_Branco':'BR','America/Campo_Grande':'BR','America/Maceio':'BR','America/Araguaina':'BR','America/Santarem':'BR','America/Boa_Vista':'BR','America/Noronha':'BR','America/Eirunepe':'BR',
  'America/Mexico_City':'MX','America/Cancun':'MX','America/Merida':'MX','America/Monterrey':'MX','America/Tijuana':'MX','America/Chihuahua':'MX','America/Mazatlan':'MX','America/Hermosillo':'MX','America/Matamoros':'MX','America/Ojinaga':'MX','America/Bahia_Banderas':'MX','America/Ciudad_Juarez':'MX',
  'America/Buenos_Aires':'AR',
  'America/Toronto':'CA','America/Vancouver':'CA','America/Edmonton':'CA','America/Winnipeg':'CA','America/Halifax':'CA','America/St_Johns':'CA','America/Regina':'CA','America/Montreal':'CA','America/Moncton':'CA','America/Whitehorse':'CA','America/Yellowknife':'CA','America/Iqaluit':'CA','America/Dawson':'CA',
  'America/New_York':'US','America/Chicago':'US','America/Denver':'US','America/Los_Angeles':'US','America/Phoenix':'US','America/Anchorage':'US','Pacific/Honolulu':'US','America/Detroit':'US','America/Boise':'US','America/Juneau':'US','America/Sitka':'US','America/Nome':'US','America/Adak':'US',
});
const TZ_PREFIX_TO_REGION=[
  ['Australia/','AU'],['America/Argentina/','AR'],['America/Indiana/','US'],['America/Kentucky/','US'],
  ['America/North_Dakota/','US'],['US/','US'],['Canada/','CA'],['Brazil/','BR'],['Mexico/','MX'],
];

export function regionName(code){return REGION_NAMES[String(code||'').toUpperCase()]||String(code||'US').toUpperCase();}

export function detectRegion({
  timeZone=(()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}})(),
  languages=(typeof navigator!=='undefined'?(navigator.languages?.length?navigator.languages:[navigator.language]):[]),
  supported=SUPPORTED_REGIONS,
}={}){
  const allowed=new Set(Array.from(supported,c=>String(c).toUpperCase()));
  const tz=String(timeZone||'').trim();
  let tzRegion=TZ_TO_REGION[tz]||null;
  if(!tzRegion){for(const [prefix,cc] of TZ_PREFIX_TO_REGION){if(tz.startsWith(prefix)){tzRegion=cc;break;}}}
  if(tzRegion&&allowed.has(tzRegion))return tzRegion;
  for(const tag of languages||[]){
    const match=String(tag||'').match(/[-_]([A-Za-z]{2})(?:[-_]|$)/);
    if(match){const cc=match[1].toUpperCase();if(allowed.has(cc))return cc;}
  }
  return allowed.has('US')?'US':([...allowed][0]||'US');
}

// A hint that this origin finished setup before, so a reload can skip the onboarding card.
export const READY_HINT='cadence-ready-hint';
export function readReadyHint(storage){try{return storage?.getItem(READY_HINT)==='1';}catch{return false;}}
export function writeReadyHint(storage,ready){try{if(ready)storage?.setItem(READY_HINT,'1');else storage?.removeItem(READY_HINT);}catch{}}
// Silent checks never reveal the setup card; only real work or a failure does.
export function setupPresentation(phase,hint=false){
  const showCard=!['checking','ready','updating'].includes(phase);
  const status=phase==='ready'?'Tap to identify music offline':phase==='checking'?(hint?'Tap to identify music offline':'Getting ready'):phase==='updating'?'Updating the song library':phase==='error'?'Not ready yet':'Setting up';
  return {showCard,status,micLocked:phase!=='ready'};
}

export function relativeTime(at,now=Date.now()){
  const seconds=Math.round((now-at)/1000);
  if(seconds<45)return 'Just now';
  const minutes=Math.round(seconds/60);if(minutes<60)return `${minutes} min ago`;
  const hours=Math.round(minutes/60);if(hours<24)return `${hours} h ago`;
  return `${Math.round(hours/24)} d ago`;
}
