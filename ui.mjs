const EASE='cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_OUT='cubic-bezier(0.23, 1, 0.32, 1)';

// Eases a progress value toward the latest real reading every frame, so sparse updates read as one continuous motion.
export function smoothProgress(apply,{tau=220}={}){
  let current=0,target=0,frame=0,last=0;
  const tick=now=>{
    const dt=Math.min(64,now-(last||now));last=now;
    current+=(target-current)*(1-Math.exp(-dt/tau));
    if(Math.abs(target-current)<0.0005)current=target;
    apply(current);
    frame=current===target?0:requestAnimationFrame(tick);
  };
  return {
    set(value,{instant=false}={}){
      target=Math.max(0,Math.min(1,value));
      if(instant||target<current){cancelAnimationFrame(frame);frame=0;current=target;apply(current);return;}
      if(!frame){last=0;frame=requestAnimationFrame(tick);}
    },
    get value(){return target;},
  };
}

export function progressBar(bar){return smoothProgress(value=>{bar.style.transform=`scaleX(${value})`;});}

// Smoothly interpolates a container's height across a DOM mutation, safely interruptible on rapid calls.
let morphSeq=0;
export function morphHeight(el,mutate,{duration=280}={}){
  if(!el||el.hidden){mutate();return;}
  const before=el.getBoundingClientRect().height;
  el.getAnimations().filter(a=>a.id==='morph-h').forEach(a=>a.cancel());
  el.style.overflow='';
  mutate();
  if(el.hidden)return;
  const after=el.getBoundingClientRect().height;
  if(Math.abs(after-before)<1)return;
  const token=++morphSeq;el._morphToken=token;
  el.style.overflow='hidden';
  const anim=el.animate([{height:`${before}px`},{height:`${after}px`}],{id:'morph-h',duration,easing:EASE});
  const done=()=>{if(el._morphToken===token)el.style.overflow='';};
  anim.finished.then(done,done);
}

// Interruptible vertical fade-slide for discrete status text changes.
let swapSeq=0;
export function swapText(el,text){
  if(!el||el.textContent===text)return;
  const token=++swapSeq;el._swapToken=token;
  el.getAnimations().filter(a=>a.id==='swap-t').forEach(a=>a.cancel());
  if(!el.textContent||el.hidden||el.offsetParent===null){el.textContent=text;return;}
  el.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-4px)'}],{id:'swap-t',duration:100,easing:EASE_OUT}).finished.then(()=>{
    if(el._swapToken!==token)return;
    el.textContent=text;
    el.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{id:'swap-t',duration:170,easing:EASE_OUT});
  },()=>{});
}

// Smoothly animates a <details> accordion open and closed, safely handling rapid clicks.
export function animateDetails(details){
  if(!details)return;
  const summary=details.querySelector('summary');
  let anim=null,targetOpen=details.open,token=0;
  summary?.addEventListener('click',event=>{
    event.preventDefault();
    const start=details.getBoundingClientRect().height;
    if(anim){anim.cancel();anim=null;}
    const myToken=++token;
    targetOpen=!targetOpen;
    if(!targetOpen){
      const end=summary.getBoundingClientRect().height;
      details.style.overflow='hidden';
      anim=details.animate([{height:`${start}px`},{height:`${end}px`}],{duration:220,easing:EASE});
      anim.finished.then(()=>{if(token!==myToken)return;details.open=false;details.style.overflow='';anim=null;},()=>{if(token===myToken){details.style.overflow='';anim=null;}});
    }else{
      details.open=true;
      const end=details.getBoundingClientRect().height;
      details.style.overflow='hidden';
      anim=details.animate([{height:`${start}px`},{height:`${end}px`}],{duration:260,easing:EASE});
      anim.finished.then(()=>{if(token!==myToken)return;details.style.overflow='';anim=null;},()=>{if(token===myToken){details.style.overflow='';anim=null;}});
    }
  });
}

// Slides a GPU-composited clip-path highlight pill behind the active item in a segmented control.
export function segmentedThumb(container,getActive){
  if(!container)return ()=>{};
  const thumb=document.createElement('span');
  thumb.className='seg-thumb';thumb.setAttribute('aria-hidden','true');
  container.prepend(thumb);
  let ready=false,resizeRaf=0;
  const place=(animate=true)=>{
    const active=getActive();
    if(!active||container.offsetParent===null)return;
    const pad=3,inner=Math.max(1,container.clientWidth-pad*2),left=Math.max(0,active.offsetLeft-pad),right=Math.max(0,inner-(left+active.offsetWidth));
    const clip=`inset(0 ${right}px 0 ${left}px round 999px)`;
    if(!ready||!animate){thumb.style.transition='none';thumb.style.clipPath=clip;void thumb.offsetWidth;thumb.style.transition='';ready=true;return;}
    thumb.style.clipPath=clip;
  };
  window.addEventListener('resize',()=>{if(!resizeRaf)resizeRaf=requestAnimationFrame(()=>{resizeRaf=0;place(false);});},{passive:true});
  return place;
}

export function segmentedNav(nav){return segmentedThumb(nav,()=>nav?.querySelector('a[aria-current]'));}

// Info buttons: hover or focus shows the tooltip, a tap toggles it, Escape closes it.
export function setupTips(root=document){
  let open=null,shownAt=0;
  // Fixed positioning keeps tips clear of clipped containers; the tip stays inside the viewport.
  const place=tip=>{
    const button=document.querySelector(`[aria-describedby="${tip.id}"]`).getBoundingClientRect(),width=document.documentElement.clientWidth,margin=12;
    const box=tip.getBoundingClientRect(),left=Math.max(margin,Math.min(button.left-8,width-margin-box.width));
    const below=button.bottom+6+box.height<=window.innerHeight-margin;
    tip.style.left=`${left}px`;tip.style.top=`${below?button.bottom+6:button.top-6-box.height}px`;
    tip.style.transformOrigin=`${button.left+button.width/2-left}px ${below?'0':'100%'}`;
  };
  const show=button=>{if(open===button)return;if(open)hide(open);open=button;shownAt=performance.now();button.setAttribute('aria-expanded','true');place(document.getElementById(button.getAttribute('aria-describedby')));};
  const hide=button=>{button.setAttribute('aria-expanded','false');if(open===button)open=null;};
  for(const button of root.querySelectorAll('.info')){
    button.setAttribute('aria-expanded','false');
    button.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse')show(button);});
    button.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse')hide(button);});
    button.addEventListener('focus',()=>show(button));
    button.addEventListener('blur',()=>hide(button));
    // A tap focuses and clicks in one gesture; only a later tap closes.
    button.addEventListener('click',event=>{event.preventDefault();if(open!==button||event.pointerType==='mouse')show(button);else if(performance.now()-shownAt>400)hide(button);});
  }
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&open)hide(open);});
  document.addEventListener('pointerdown',event=>{if(open&&!open.contains(event.target))hide(open);});
  window.addEventListener('scroll',()=>{if(open)place(document.getElementById(open.getAttribute('aria-describedby')));},{passive:true});
  window.addEventListener('resize',()=>{if(open)hide(open);});
}
