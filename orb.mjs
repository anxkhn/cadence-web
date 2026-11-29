// Nine interactive Canvas 2D listening orb styles for Cadence.
// Supports shuffle-on-load, continuous orange-to-green blending, style crossfade, and view suspension.

export const ORB_STYLES=Object.freeze([
  {id:'liquid',name:'Liquid Blob'},
  {id:'ferrofluid',name:'Ferrofluid Vinyl'},
  {id:'lissajous',name:'Lissajous Ribbons'},
  {id:'squiggle-eq',name:'Squiggle Halo'},
  {id:'pill',name:'Pill Oscilloscope'},
  {id:'plasma',name:'Aurora Plasma'},
  {id:'jelly',name:'Elastic Jelly'},
  {id:'sunburst',name:'Sonic Sunburst'},
  {id:'dial',name:'Swiss Dial'},
]);

export const ORB_STORAGE_KEY='cadence-orb-style';
const LAST_KEY='cadence-orb-last';
const VALID=new Set(ORB_STYLES.map(s=>s.id));

export function readOrbPreference(storage=globalThis.localStorage){
  try{const v=storage?.getItem(ORB_STORAGE_KEY);return v&&VALID.has(v)?v:'shuffle';}catch{return 'shuffle';}
}
export function writeOrbPreference(value,storage=globalThis.localStorage){
  try{if(value&&VALID.has(value))storage?.setItem(ORB_STORAGE_KEY,value);else storage?.removeItem(ORB_STORAGE_KEY);}catch{}
}
export function resolveOrbStyle(pref=readOrbPreference(),session=globalThis.sessionStorage,rng=Math.random){
  if(pref&&VALID.has(pref))return pref;
  let last='';
  try{last=session?.getItem(LAST_KEY)||'';}catch{}
  const pool=ORB_STYLES.filter(s=>s.id!==last);
  const pick=pool[Math.floor(rng()*pool.length)]?.id||ORB_STYLES[0].id;
  try{session?.setItem(LAST_KEY,pick);}catch{}
  return pick;
}

const mix=(a,b,t,alpha=1)=>`rgba(${Math.round(a[0]+(b[0]-a[0])*t)},${Math.round(a[1]+(b[1]-a[1])*t)},${Math.round(a[2]+(b[2]-a[2])*t)},${alpha})`;
const C_HI=[255,155,87],C_MID=[240,106,43],C_LO=[168,52,11],C_ALT=[214,46,73];
const G_HI=[126,242,166],G_MID=[60,208,112],G_LO=[22,110,56],G_ALT=[29,156,77];

function drawMicGlyph(ctx,cx,cy,scale,alpha,color='#fff'){
  if(alpha<=0.01)return;
  ctx.save();ctx.globalAlpha*=alpha;ctx.translate(cx,cy);ctx.scale(scale,scale);
  ctx.strokeStyle=color;ctx.lineWidth=2.1;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();ctx.roundRect(-4.5,-11,9,15,4.5);ctx.stroke();
  ctx.beginPath();ctx.arc(0,-1,8.5,0.12*Math.PI,0.88*Math.PI);ctx.stroke();
  ctx.beginPath();ctx.moveTo(0,7.5);ctx.lineTo(0,12);ctx.stroke();
  ctx.restore();
}
function drawEQGlyph(ctx,cx,cy,bands,alpha,color='#fff',width=36){
  if(alpha<=0.01)return;
  ctx.save();ctx.globalAlpha*=alpha;ctx.fillStyle=color;
  const n=5,gap=width/n,barW=3.4;
  for(let i=0;i<n;i++){
    const h=7+(bands[i*2+1]||0.2)*22;
    const x=cx-(n-1)*gap/2+i*gap-barW/2;
    ctx.beginPath();ctx.roundRect(x,cy-h/2,barW,h,2);ctx.fill();
  }
  ctx.restore();
}
function drawCheckGlyph(ctx,cx,cy,scale,alpha,color='#fff'){
  if(alpha<=0.01)return;
  ctx.save();ctx.globalAlpha*=alpha;ctx.translate(cx,cy);ctx.scale(scale,scale);
  ctx.strokeStyle=color;ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();ctx.moveTo(-9,1);ctx.lineTo(-2.5,7.5);ctx.lineTo(10,-7);ctx.stroke();
  ctx.restore();
}
function drawSquiggleArc(ctx,cx,cy,radius,startA,endA,amp,freq,phase,color,lineWidth=3.5){
  if(endA<=startA+0.005)return;
  const steps=Math.max(24,Math.ceil((endA-startA)*56));
  ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.lineCap='round';ctx.beginPath();
  for(let i=0;i<=steps;i++){
    const u=i/steps,a=startA+(endA-startA)*u;
    const env=Math.sin(Math.min(1,u*12)*Math.PI/2)*Math.sin(Math.min(1,(1-u)*12)*Math.PI/2);
    const r=radius+Math.sin(a*freq+phase)*amp*env;
    const x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
    if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  }
  ctx.stroke();ctx.restore();
}

function synthBands(t,level){
  const energy=Math.max(0.03,level);
  const out=new Array(16);
  for(let i=0;i<16;i++){
    const f=i/15;
    out[i]=Math.max(0.04,Math.min(1,energy*(0.55+0.45*Math.sin(t*(3.4+i*0.85)+i*1.15))*(1-f*0.35)+0.06*level*Math.sin(t*2.1+i)));
  }
  return out;
}

const RENDERERS={
  liquid(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found,baseR=72+m*7+a.level*12*m;
    const glow=ctx.createRadialGradient(cx,cy,22,cx,cy,165);
    glow.addColorStop(0,mix(C_MID,G_MID,f,0.16+m*0.24+a.level*0.14));
    glow.addColorStop(1,'transparent');
    ctx.fillStyle=glow;ctx.fillRect(0,0,440,440);
    if(m>0.02||f>0.02){
      ctx.strokeStyle=p.track;ctx.lineWidth=3;ctx.beginPath();ctx.arc(cx,cy,120,0,Math.PI*2);ctx.stroke();
      const endA=-Math.PI/2+Math.PI*2*s.progress;
      const amp=(4.5+a.level*6)*m*(1-f*0.88);
      drawSquiggleArc(ctx,cx,cy,120,-Math.PI/2,endA,amp,18,-t*7,mix(C_HI,G_MID,f),4.5);
    }
    ctx.beginPath();
    const pts=96;
    for(let i=0;i<=pts;i++){
      const ang=(i/pts)*Math.PI*2;
      const idleBreath=Math.sin(ang*3+t*1.2)*1.6*(1-m);
      const wobble=(Math.sin(ang*3+t*3.4)*5.5+Math.cos(ang*5-t*4.7)*3.8+Math.sin(ang*2+t*2.1)*4)*m*(0.45+a.level*1.1)*(1-f*0.85);
      const r=baseR+idleBreath+wobble;
      const x=cx+Math.cos(ang)*r,y=cy+Math.sin(ang)*r;
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.closePath();
    const g=ctx.createRadialGradient(cx-26,cy-28,8,cx,cy,baseR+22);
    g.addColorStop(0,mix(C_HI,G_HI,f));g.addColorStop(0.55,mix(C_MID,G_MID,f));g.addColorStop(1,mix(C_LO,G_LO,f));
    ctx.fillStyle=g;ctx.fill();
    drawMicGlyph(ctx,cx,cy,1.65,(1-m)*(1-f));
    drawEQGlyph(ctx,cx,cy,a.bands,m*(1-f),'#fff',40);
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  ferrofluid(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    for(let i=0;i<4;i++){
      const r=90+i*12;
      ctx.strokeStyle=p.track;ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
      ctx.strokeStyle=mix(C_HI,G_MID,f,0.2*m+0.12*f);
      ctx.beginPath();ctx.arc(cx,cy,r,t*(1.2+i*0.2)+i,t*(1.2+i*0.2)+i+0.68);ctx.stroke();
    }
    ctx.beginPath();
    const spikes=120;
    for(let i=0;i<=spikes;i++){
      const ang=(i/spikes)*Math.PI*2;
      const band=a.bands[Math.floor((i/spikes)*16)%16];
      const spike=Math.pow(Math.max(0,Math.sin(ang*14+t*5)),3)*(10+band*28)*m*(1-f*0.92);
      const r=72+spike;
      const x=cx+Math.cos(ang)*r,y=cy+Math.sin(ang)*r;
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.closePath();
    const fg=ctx.createRadialGradient(cx,cy,38,cx,cy,116);
    fg.addColorStop(0,'#1b1b20');fg.addColorStop(0.62,mix(C_MID,G_MID,f));fg.addColorStop(1,mix(C_HI,G_HI,f));
    ctx.fillStyle=fg;ctx.fill();
    const dg=ctx.createRadialGradient(cx-18,cy-20,6,cx,cy,62);
    dg.addColorStop(0,'#2c2c34');dg.addColorStop(1,'#121216');
    ctx.fillStyle=dg;ctx.beginPath();ctx.arc(cx,cy,60,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=mix(C_HI,G_MID,f,0.6+0.4*f);ctx.lineWidth=2.2;ctx.stroke();
    if(m>0.02||f>0.02){
      ctx.strokeStyle=mix(C_MID,G_MID,f);ctx.lineWidth=4;ctx.lineCap='round';
      ctx.beginPath();ctx.arc(cx,cy,134,-Math.PI/2,-Math.PI/2+Math.PI*2*s.progress);ctx.stroke();
    }
    const accent=mix(C_HI,G_MID,f);
    drawMicGlyph(ctx,cx,cy,1.55,(1-m)*(1-f),accent);
    drawEQGlyph(ctx,cx,cy,a.bands,m*(1-f),accent,36);
    drawCheckGlyph(ctx,cx,cy,1.7,f,accent);
  },

  lissajous(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    const bg=ctx.createRadialGradient(cx-26,cy-30,10,cx,cy,106);
    bg.addColorStop(0,p.glassA);bg.addColorStop(1,p.glassB);
    ctx.fillStyle=bg;ctx.beginPath();ctx.arc(cx,cy,104,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=p.trackStrong;ctx.lineWidth=1.5;ctx.stroke();
    ctx.save();
    ctx.globalCompositeOperation=p.dark?'lighter':'source-over';
    const colors=[mix(C_MID,G_MID,f),mix(C_HI,G_HI,f),mix(C_ALT,G_ALT,f)];
    for(let k=0;k<3;k++){
      ctx.beginPath();
      const steps=140,amp=(14+a.level*38)*m*(1-f*0.72)+4*(1-m);
      for(let i=0;i<=steps;i++){
        const u=(i/steps)*Math.PI*2;
        const r=72+Math.sin(u*(2+k)+t*(2.1+k*0.7)+k*2)*amp*Math.cos(u*(1+k)-t*1.4);
        const x=cx+Math.cos(u+t*(0.35+k*0.18))*r,y=cy+Math.sin(u+t*(0.35+k*0.18))*r;
        if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      }
      ctx.closePath();
      ctx.strokeStyle=colors[k];ctx.lineWidth=3.6;ctx.globalAlpha*=0.76;ctx.stroke();
    }
    ctx.restore();
    if(m>0.02||f>0.02){
      const progA=-Math.PI/2+Math.PI*2*s.progress;
      ctx.strokeStyle=mix(C_HI,G_MID,f);ctx.lineWidth=3.5;ctx.lineCap='round';
      ctx.beginPath();ctx.arc(cx,cy,122,-Math.PI/2,progA);ctx.stroke();
      ctx.fillStyle=p.ink;ctx.beginPath();ctx.arc(cx+Math.cos(progA)*122,cy+Math.sin(progA)*122,5,0,Math.PI*2);ctx.fill();
    }
    drawMicGlyph(ctx,cx,cy,1.6,(1-f),p.ink);
    drawCheckGlyph(ctx,cx,cy,1.75,f,mix(C_HI,G_MID,f));
  },

  'squiggle-eq'(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    if(m>0.05){
      for(let i=0;i<3;i++){
        const pr=(t*0.55+i/3)%1,r=72+pr*76;
        ctx.strokeStyle=mix(C_MID,G_MID,f,(1-pr)*0.4*m);
        ctx.lineWidth=2;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
      }
      drawSquiggleArc(ctx,cx,cy,112,0,Math.PI*2,(3+a.level*7)*m*(1-f),12,t*4.5,mix(C_HI,G_MID,f,0.32),2.5);
      drawSquiggleArc(ctx,cx,cy,112,-Math.PI/2,-Math.PI/2+Math.PI*2*s.progress,(4.5+a.level*7)*m*(1-f*0.9),12,t*4.5,mix(C_MID,G_MID,f),4.8);
    }
    const size=136-m*8+a.level*11*m,rad=(1-m)*68+m*(30+f*38);
    ctx.save();ctx.translate(cx,cy);ctx.rotate(m*Math.sin(t*1.6)*0.08*(1-f));
    const g=ctx.createLinearGradient(-68,-68,68,68);
    g.addColorStop(0,mix(C_HI,G_HI,f));g.addColorStop(1,mix(C_LO,G_LO,f));
    ctx.fillStyle=g;ctx.beginPath();ctx.roundRect(-size/2,-size/2,size,size,rad);ctx.fill();
    ctx.restore();
    drawMicGlyph(ctx,cx,cy,1.65,(1-m)*(1-f));
    drawEQGlyph(ctx,cx,cy,a.bands,m*(1-f),'#fff',44);
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  pill(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    const w=146+m*210*(1-f*0.92),h=146-m*48*(1-f*0.92),rad=h/2;
    ctx.save();
    ctx.shadowColor=mix(C_MID,G_MID,f,0.38);ctx.shadowBlur=28;
    const darkMix=m*(1-f);
    const topC=darkMix>0.5?[27,27,32]:C_HI,botC=darkMix>0.5?[19,19,23]:C_LO;
    const g=ctx.createLinearGradient(cx-w/2,cy-h/2,cx+w/2,cy+h/2);
    g.addColorStop(0,mix(topC,G_MID,f));g.addColorStop(1,mix(botC,G_LO,f));
    ctx.fillStyle=g;ctx.beginPath();ctx.roundRect(cx-w/2,cy-h/2,w,h,rad);ctx.fill();
    ctx.restore();
    ctx.strokeStyle=mix(C_MID,G_MID,f,0.35+0.4*m+0.25*f);
    ctx.lineWidth=2.2;ctx.beginPath();ctx.roundRect(cx-w/2,cy-h/2,w,h,rad);ctx.stroke();
    if(m>0.25&&f<0.6){
      ctx.save();ctx.globalAlpha*=m*(1-f);
      ctx.fillStyle='#f06a2b';ctx.beginPath();ctx.arc(cx-w/2+30,cy,5.5+Math.sin(t*7)*1.2,0,Math.PI*2);ctx.fill();
      ctx.beginPath();
      const left=cx-w/2+54,right=cx+w/2-68;
      for(let x=left;x<=right;x+=3){
        const u=(x-left)/(right-left),env=Math.sin(u*Math.PI);
        const y=cy+(Math.sin(u*18-t*14)*15+Math.sin(u*31+t*9)*8)*env*(0.35+a.level*1.15);
        if(x===left)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      }
      ctx.strokeStyle='#ff9c54';ctx.lineWidth=3.2;ctx.lineCap='round';ctx.stroke();
      ctx.fillStyle='#f5f5f7';ctx.font='600 16px ui-monospace, SF Mono, monospace';
      ctx.textAlign='right';ctx.textBaseline='middle';
      const sec=Math.min(12,Math.floor(s.progress*12));
      ctx.fillText(`0:${String(sec).padStart(2,'0')}`,cx+w/2-22,cy+1);
      ctx.fillStyle=p.track;ctx.beginPath();ctx.roundRect(cx-108,cy+h/2+18,216,4.5,2.5);ctx.fill();
      ctx.fillStyle=mix(C_MID,G_MID,f);ctx.beginPath();ctx.roundRect(cx-108,cy+h/2+18,216*s.progress,4.5,2.5);ctx.fill();
      ctx.restore();
    }
    drawMicGlyph(ctx,cx,cy,1.65,(1-m)*(1-f));
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  plasma(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found,R=78+a.level*10*m;
    ctx.save();ctx.beginPath();ctx.arc(cx,cy,R,0,Math.PI*2);ctx.clip();
    ctx.fillStyle='#1a0e0a';ctx.fillRect(cx-R,cy-R,R*2,R*2);
    const blobs=[
      {c:mix(C_MID,G_MID,f),x:Math.cos(t*2.1)*34,y:Math.sin(t*1.7)*34,r:68},
      {c:mix(C_HI,G_HI,f),x:Math.cos(-t*1.8+2)*36,y:Math.sin(-t*2.4+1)*30,r:60},
      {c:mix(C_ALT,G_ALT,f),x:Math.cos(t*1.3+4)*28,y:Math.sin(t*2.8+3)*36,r:62},
    ];
    for(const b of blobs){
      const bx=cx+b.x*(0.25+0.75*m),by=cy+b.y*(0.25+0.75*m);
      const g=ctx.createRadialGradient(bx,by,4,bx,by,b.r+a.level*22*m);
      g.addColorStop(0,b.c);g.addColorStop(1,'transparent');
      ctx.fillStyle=g;ctx.fillRect(cx-R,cy-R,R*2,R*2);
    }
    ctx.restore();
    ctx.strokeStyle=p.trackStrong;ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(cx,cy,R,0,Math.PI*2);ctx.stroke();
    if(m>0.02||f>0.02){
      const segs=12;
      for(let i=0;i<segs;i++){
        const a0=-Math.PI/2+(i/segs)*Math.PI*2+t*0.35*m,lit=(i/segs)<=s.progress;
        const span=((Math.PI*2)/segs)*(0.45+(lit?a.level*0.3:0));
        ctx.strokeStyle=lit?mix(C_HI,G_MID,f):p.track;
        ctx.lineWidth=lit?4.8:2.6;ctx.lineCap='round';
        ctx.beginPath();ctx.arc(cx,cy,118,a0,a0+span);ctx.stroke();
      }
    }
    drawMicGlyph(ctx,cx,cy,1.65,(1-f));
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  jelly(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    const sx=1+Math.sin(t*7.5)*0.08*(0.4+a.level)*m*(1-f),sy=1/sx;
    ctx.save();ctx.translate(cx,cy);ctx.scale(sx,sy);
    const r=76+a.level*9*m;
    const g=ctx.createRadialGradient(-22,-26,6,0,0,r+12);
    g.addColorStop(0,mix(C_HI,G_HI,f));g.addColorStop(0.55,mix(C_MID,G_MID,f));g.addColorStop(1,mix(C_LO,G_LO,f));
    ctx.fillStyle=g;ctx.beginPath();ctx.roundRect(-r,-r,r*2,r*2,r*(1-m*0.32*(1-f)));ctx.fill();
    ctx.fillStyle='rgba(255,255,255,0.18)';ctx.beginPath();ctx.ellipse(-18,-38,26,12,-0.35,0,Math.PI*2);ctx.fill();
    ctx.restore();
    if(m>0.02||f>0.02){
      const beads=8;
      for(let i=0;i<beads;i++){
        const ang=-Math.PI/2+(i/beads)*Math.PI*2+t*1.4*m;
        const dist=116+Math.sin(t*5+i*1.2)*8*m*(0.3+a.level);
        const rad=3.5+(a.bands[i*2]||0.3)*5.5*m;
        ctx.fillStyle=(i/beads)<=s.progress?mix(C_HI,G_MID,f):p.trackStrong;
        ctx.beginPath();ctx.arc(cx+Math.cos(ang)*dist,cy+Math.sin(ang)*dist,rad,0,Math.PI*2);ctx.fill();
      }
    }
    drawMicGlyph(ctx,cx,cy,1.65,(1-m)*(1-f));
    drawEQGlyph(ctx,cx,cy,a.bands,m*(1-f),'#fff',40);
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  sunburst(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    const bars=48;
    for(let i=0;i<bars;i++){
      const ang=-Math.PI/2+(i/bars)*Math.PI*2,band=a.bands[i%16];
      const len=6+(band*34+Math.sin(t*6+i*0.5)*6)*m*(1-f*0.72),inner=82;
      const lit=(m>0.02||f>0.02)&&(i/bars)<=s.progress;
      ctx.strokeStyle=lit?mix(C_HI,G_MID,f):p.trackStrong;
      ctx.lineWidth=lit?3.2:2;ctx.lineCap='round';
      ctx.beginPath();ctx.moveTo(cx+Math.cos(ang)*inner,cy+Math.sin(ang)*inner);
      ctx.lineTo(cx+Math.cos(ang)*(inner+len),cy+Math.sin(ang)*(inner+len));ctx.stroke();
    }
    const g=ctx.createRadialGradient(cx-20,cy-20,6,cx,cy,68);
    g.addColorStop(0,mix(C_HI,G_HI,f));g.addColorStop(1,mix(C_LO,G_LO,f));
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,68,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,0.14)';ctx.lineWidth=1.5;ctx.stroke();
    drawMicGlyph(ctx,cx,cy,1.6,(1-f));
    drawCheckGlyph(ctx,cx,cy,1.75,f);
  },

  dial(ctx,t,a,s,p){
    const cx=220,cy=220,m=s.morph,f=s.found;
    const ticks=60;
    for(let i=0;i<ticks;i++){
      const ang=(i/ticks)*Math.PI*2+t*0.25*m,major=i%5===0;
      const r0=major?126:131,r1=138;
      ctx.strokeStyle=major?p.trackStrong:p.track;ctx.lineWidth=major?2:1.2;
      ctx.beginPath();ctx.moveTo(cx+Math.cos(ang)*r0,cy+Math.sin(ang)*r0);
      ctx.lineTo(cx+Math.cos(ang)*r1,cy+Math.sin(ang)*r1);ctx.stroke();
    }
    if(m>0.02||f>0.02){
      const endA=-Math.PI/2+Math.PI*2*s.progress;
      drawSquiggleArc(ctx,cx,cy,104,-Math.PI/2,endA,(6+a.level*6.5)*m*(1-f*0.9),15,-t*6,mix(C_MID,G_MID,f),7.5);
    }
    const accent=mix(C_MID,G_MID,f);
    ctx.fillStyle=p.dark?'#18181e':'#ffffff';
    ctx.beginPath();ctx.arc(cx,cy,68+a.level*5*m,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=accent;ctx.lineWidth=2.8;ctx.stroke();
    drawMicGlyph(ctx,cx,cy,1.55,(1-m)*(1-f),accent);
    drawEQGlyph(ctx,cx,cy,a.bands,m*(1-f),accent,40);
    drawCheckGlyph(ctx,cx,cy,1.75,f,accent);
  },
};

export function createOrb(canvas,{style=resolveOrbStyle()}={}){
  const ctx=canvas.getContext('2d');
  const darkQuery=matchMedia('(prefers-color-scheme: dark)');
  let activeStyle=VALID.has(style)?style:ORB_STYLES[0].id,prevStyle=null,blend=1;
  let state='locked',targetLevel=0,level=0,morph=0,found=0,progress=0,frame=0,last=0,phase=0,active=true;
  let finishAnim=null;

  const palette=()=>darkQuery.matches
    ?{dark:true,track:'rgba(255,255,255,0.09)',trackStrong:'rgba(255,255,255,0.22)',glassA:'rgba(255,255,255,0.09)',glassB:'rgba(255,255,255,0.015)',ink:'#ffffff'}
    :{dark:false,track:'rgba(24,24,30,0.1)',trackStrong:'rgba(24,24,30,0.24)',glassA:'rgba(24,24,30,0.07)',glassB:'rgba(24,24,30,0.015)',ink:'#18181e'};

  function drawLocked(t,p){
    const cx=220,cy=220,r=82+Math.sin(t*1.8)*2;
    const g=ctx.createRadialGradient(cx-24,cy-28,8,cx,cy,r+12);
    g.addColorStop(0,p.dark?'rgba(240,106,43,0.22)':'rgba(240,106,43,0.16)');
    g.addColorStop(1,p.dark?'#222228':'#ececf0');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=p.dark?'rgba(240,106,43,0.32)':'rgba(240,106,43,0.28)';ctx.lineWidth=2.5;ctx.stroke();
    drawMicGlyph(ctx,cx,cy,1.9,1,'#f06a2b');
  }

  function tick(now){
    frame=0;
    if(document.hidden||!active)return;
    const dt=Math.min(0.05,(now-(last||now))/1000);last=now;phase+=dt;
    const listening=state==='listening'||state==='checking';
    const targetMorph=listening||state==='found'?1:0;
    const targetFound=state==='found'?1:0;
    morph+=(targetMorph-morph)*Math.min(1,dt*8.5);
    found+=(targetFound-found)*Math.min(1,dt*9);
    const liveLevel=listening?Math.max(0.14,targetLevel):state==='requesting'?0.05:0;
    level+=(liveLevel-level)*Math.min(1,dt*10);
    if(blend<1){blend=Math.min(1,blend+dt/0.24);if(blend>=1)prevStyle=null;}
    if(finishAnim){
      const u=Math.min(1,(now-finishAnim.start)/finishAnim.duration);
      const eased=1-Math.pow(1-u,3);
      progress=finishAnim.from+(1-finishAnim.from)*eased;
      if(u>=1){const done=finishAnim.resolve;finishAnim=null;done();}
    }
    ctx.clearRect(0,0,440,440);
    const p=palette();
    if(state==='locked'){
      drawLocked(phase,p);
    }else{
      const audio={level,bands:synthBands(phase,level)},st={morph,found,progress};
      if(prevStyle&&blend<1){
        ctx.save();ctx.globalAlpha=1-blend;(RENDERERS[prevStyle]||RENDERERS.liquid)(ctx,phase,audio,st,p);ctx.restore();
        ctx.save();ctx.globalAlpha=blend;(RENDERERS[activeStyle]||RENDERERS.liquid)(ctx,phase,audio,st,p);ctx.restore();
      }else{
        (RENDERERS[activeStyle]||RENDERERS.liquid)(ctx,phase,audio,st,p);
      }
    }
    frame=requestAnimationFrame(tick);
  }
  function start(){if(!frame&&active&&!document.hidden){last=0;frame=requestAnimationFrame(tick);}}
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)start();});
  start();

  return {
    get style(){return activeStyle;},
    setActive(on){active=!!on;if(active)start();else if(frame){cancelAnimationFrame(frame);frame=0;}},
    setStyle(next){
      if(!VALID.has(next)||next===activeStyle)return;
      prevStyle=activeStyle;activeStyle=next;blend=0;start();
    },
    setState(next){
      state=next;
      if(next==='idle'){finishAnim=null;progress=0;targetLevel=0;}
      start();
    },
    setLevel(v){targetLevel=Math.max(0,Math.min(1,v));},
    setProgress(p){if(!finishAnim)progress=Math.max(0,Math.min(1,p));},
    finishProgress(){
      state='found';
      if(progress>=0.99)return new Promise(r=>setTimeout(r,260));
      return new Promise(resolve=>{
        finishAnim={from:progress,start:performance.now(),duration:380,resolve:()=>setTimeout(resolve,180)};
      });
    },
  };
}
