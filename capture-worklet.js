class LocalPcmCapture extends AudioWorkletProcessor {
  constructor(options){
    super();this.remaining=Math.round(sampleRate*options.processorOptions.seconds);
    this.chunk=new Float32Array(4096);this.position=0;this.count=0;
  }
  flush(){
    if(this.position){const samples=this.chunk.slice(0,this.position);this.port.postMessage({samples,count:this.count},[samples.buffer]);this.position=0;}
  }
  process(inputs){
    const channels=inputs[0];
    if(!channels?.length)return this.remaining>0;
    const frames=Math.min(channels[0].length,this.remaining);
    for(let i=0;i<frames;i++){
      let value=0;for(const channel of channels)value+=channel[i]/channels.length;
      this.chunk[this.position++]=value;this.count++;this.remaining--;
      if(this.position===this.chunk.length)this.flush();
    }
    if(!this.remaining){this.flush();this.chunk.fill(0);this.port.postMessage({done:true});return false;}
    return true;
  }
}
registerProcessor('local-pcm-capture',LocalPcmCapture);
