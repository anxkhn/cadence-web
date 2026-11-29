import {audioPcm} from './audio-source.mjs';

export function captureAudio(kind,{seconds=12,prefixes=[seconds],signal,onProgress=()=>{},onPrefix=async()=>false}={}){
  const valid=n=>Number.isInteger(n)&&n>=2&&n<=12;
  if(!['microphone','tab'].includes(kind)||!valid(seconds)||!Array.isArray(prefixes)||!prefixes.length||prefixes.some((n,i)=>!valid(n)||n>seconds||i>0&&n<=prefixes[i-1]))throw new Error('Invalid capture settings');
  signal?.throwIfAborted();
  const media=navigator.mediaDevices;
  if(!media)throw new Error('Audio capture needs a secure context and browser support');
  if(typeof media[kind==='microphone'?'getUserMedia':'getDisplayMedia']!=='function')throw new Error(`${kind} capture is not supported here. Use a local file.`);
  // The permission request must happen in the click handler's activation, before any await.
  const request=kind==='microphone'?media.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false}):media.getDisplayMedia({video:true,audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false},systemAudio:'exclude'});
  return (async()=>{
    let stream,context,source,node,mute,timer,settle,rejectInterrupted,stopped=false,cleaned=false,closePromise=Promise.resolve(),grantedAt=null,stoppedAt=null,stopReason=null,stopError=null;
    const interrupted=new Promise((resolve,reject)=>{rejectInterrupted=reject;});
    const completion=new Promise((resolve,reject)=>{settle=error=>error?reject(error):resolve();});completion.catch(()=>{});
    const chunks=[],evaluatedPrefixes=[],skippedPrefixes=[];let count=0,next=0,queue=Promise.resolve(),pumping=false,early=false,acceptedPrefix=null;
    const captureInfo=()=>{
      const streamActiveMs=grantedAt===null?0:(stoppedAt??performance.now())-grantedAt;
      return {requestedSeconds:seconds,permissionGranted:grantedAt!==null,capturedSamples:count,capturedSeconds:context?count/context.sampleRate:0,earlyStop:stopReason==='early-match',acceptedPrefix,sampleRate:context?.sampleRate??null,stopReason,streamActiveMs,deadlineMs:seconds*1000,deadlineOverrunMs:Math.max(0,streamActiveMs-seconds*1000),evaluatedPrefixes:[...evaluatedPrefixes],skippedPrefixes:[...skippedPrefixes],audioSaved:false,audioUploaded:false,captureFrontendDifferentialVerified:false};
    };
    // Inference runs one prefix at a time. When it falls behind, it jumps to the newest complete prefix instead of queuing stale ones.
    const pump=async()=>{
      while(!early&&!signal?.aborted&&next<prefixes.length){
        let latest=-1;for(let i=next;i<prefixes.length&&count>=Math.round(prefixes[i]*context.sampleRate);i++)latest=i;
        if(latest<0)return;
        skippedPrefixes.push(...prefixes.slice(next,latest));
        const duration=prefixes[latest],samples=new Float32Array(Math.round(duration*context.sampleRate));next=latest+1;let position=0,pcm;
        for(const chunk of chunks){const length=Math.min(chunk.length,samples.length-position);samples.set(chunk.subarray(0,length),position);position+=length;if(position===samples.length)break;}
        try{pcm=await audioPcm(samples,context.sampleRate);signal?.throwIfAborted();const matched=await onPrefix(pcm,duration);evaluatedPrefixes.push(duration);if(matched&&!early){early=true;acceptedPrefix=duration;if(!stopped)stop(null,'early-match');}}
        finally{samples.fill(0);pcm?.fill(0);}
      }
    };
    const cleanup=()=>{
      if(cleaned)return;cleaned=true;
      clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());
      source?.disconnect();node?.disconnect();mute?.disconnect();
      if(node)node.port.onmessage=null;
      if(context&&context.state!=='closed')closePromise=context.close().catch(()=>{});
    };
    const stop=(error,reason)=>{if(stopped)return;stopped=true;stopReason=reason;stopError=error;cleanup();stoppedAt=performance.now();rejectInterrupted(error||new Error('Capture ended during setup'));settle(error);};
    const abort=()=>stop(signal.reason||new DOMException('Capture cancelled','AbortError'),'cancel');
    signal?.addEventListener('abort',abort,{once:true});
    try{
      request.then(candidate=>{if(stopped)candidate.getTracks().forEach(track=>track.stop());},()=>{});
      stream=await Promise.race([request,interrupted]);
      if(signal?.aborted||stopped){stream.getTracks().forEach(track=>track.stop());signal?.throwIfAborted();throw new Error('Capture cancelled');}
      grantedAt=performance.now();
      timer=setTimeout(()=>stop(context&&count>=Math.round(prefixes[0]*context.sampleRate)?null:new Error(`Capture deadline reached before a complete ${prefixes[0]}-second prefix. No padding is used.`),'deadline'),seconds*1000);
      if(!stream.getAudioTracks().length)throw new Error('No shared audio. Choose a browser tab and enable Share audio, or use a local file.');
      context=new AudioContext({sampleRate:16000});
      await Promise.race([context.audioWorklet.addModule('./capture-worklet.js'),interrupted]);signal?.throwIfAborted();if(stopped)throw stopError||new Error('Capture ended during setup');
      source=context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      node=new AudioWorkletNode(context,'local-pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],processorOptions:{seconds}});
      mute=context.createGain();mute.gain.value=0;source.connect(node);node.connect(mute);mute.connect(context.destination);
      for(const track of stream.getAudioTracks())track.addEventListener('ended',()=>stop(new Error('Audio sharing ended before recognition completed'),'track-ended'),{once:true});
      node.onprocessorerror=()=>stop(new Error('Audio capture processor failed'),'processor-error');
      node.port.onmessage=({data})=>{
        if(stopped){data.samples?.fill(0);return;}
        try{
        if(data.samples){chunks.push(data.samples);count+=data.samples.length;let energy=0;for(const value of data.samples)energy+=value*value;onProgress({seconds:count/context.sampleRate,total:seconds,capturedSamples:count,sampleRate:context.sampleRate,level:data.samples.length?Math.sqrt(energy/data.samples.length):0});}
        if(!pumping&&next<prefixes.length&&count>=Math.round(prefixes[next]*context.sampleRate)){
          pumping=true;
          queue=queue.then(pump).finally(()=>{pumping=false;});
          queue.catch(error=>stop(error,'inference-error'));
        }
        if(data.done)stop(null,'sample-limit');
        }catch(error){stop(error,'processor-error');}
      };
      await Promise.race([context.resume(),interrupted]).catch(error=>{if(!stopped||stopError)throw error;});
      await completion;await queue;signal?.throwIfAborted();
      return captureInfo();
    }catch(error){stop(error,'setup-error');if(error&&typeof error==='object'&&Object.isExtensible(error))error.capture=captureInfo();throw error;
    }finally{
      signal?.removeEventListener('abort',abort);cleanup();await queue.catch(()=>{});for(const chunk of chunks)chunk.fill(0);
      await closePromise;
    }
  })();
}
