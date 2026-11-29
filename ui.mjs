const EASE='cubic-bezier(0.32, 0.72, 0, 1)';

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

// Smoothly interpolates a container's height across a DOM mutation.
export function morphHeight(el,mutate,{duration=300}={}){
  if(el.hidden){mutate();return;}
  const before=el.getBoundingClientRect().height;
  mutate();
  if(el.hidden)return;
  const after=el.getBoundingClientRect().height;
  if(Math.abs(after-before)<1)return;
  el.getAnimations().filter(a=>a.id==='morph-h').forEach(a=>a.cancel());
  el.style.overflow='hidden';
  const anim=el.animate([{height:`${before}px`},{height:`${after}px`}],{id:'morph-h',duration,easing:EASE});
  anim.finished.then(()=>{el.style.overflow='';},()=>{el.style.overflow='';});
}

// Smoothly animates a <details> accordion open and closed without layout snaps.
export function animateDetails(details){
  if(!details)return;
  const summary=details.querySelector('summary');
  let anim=null;
  summary?.addEventListener('click',event=>{
    event.preventDefault();
    if(anim){anim.cancel();anim=null;}
    const start=details.offsetHeight;
    if(details.open){
      const end=summary.offsetHeight;
      details.style.overflow='hidden';
      anim=details.animate([{height:`${start}px`},{height:`${end}px`}],{duration:240,easing:EASE});
      anim.finished.then(()=>{details.open=false;details.style.overflow='';anim=null;},()=>{details.style.overflow='';anim=null;});
    }else{
      details.open=true;
      const end=details.offsetHeight;
      details.style.overflow='hidden';
      anim=details.animate([{height:`${start}px`},{height:`${end}px`}],{duration:280,easing:EASE});
      anim.finished.then(()=>{details.style.overflow='';anim=null;},()=>{details.style.overflow='';anim=null;});
    }
  });
}

// Slides a single highlight pill behind the active tab in a segmented control.
export function segmentedNav(nav){
  if(!nav)return ()=>false;
  const thumb=document.createElement('span');
  thumb.className='seg-thumb';thumb.setAttribute('aria-hidden','true');
  nav.prepend(thumb);
  let ready=false;
  const place=(animate=true)=>{
    const active=nav.querySelector('a[aria-current]');
    if(!active)return;
    const pad=3,inner=Math.max(1,nav.clientWidth-pad*2),left=Math.max(0,active.offsetLeft-pad),right=Math.max(0,inner-(left+active.offsetWidth));
    const clip=`inset(0 ${right}px 0 ${left}px round 999px)`;
    if(!ready||!animate){thumb.style.transition='none';thumb.style.clipPath=clip;void thumb.offsetWidth;thumb.style.transition='';ready=true;return;}
    thumb.style.clipPath=clip;
  };
  window.addEventListener('resize',()=>place(false),{passive:true});
  return place;
}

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
