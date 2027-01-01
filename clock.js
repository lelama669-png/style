'use strict';
// A single Web Audio transport. Times inside the clock are in seconds. Only
// DOM event timestamps and getOutputTimestamp().performanceTime are in ms.
class StyleClock {
  constructor(context){
    this.audio=context;
    this.lead=1/60;
    this.reset(0,0);
  }
  reset(start,cue){
    this.origin=start-cue;
    this.began=performance.now()/1000;
    this.lastFrame=this.wall=this.source=this.output=NaN;
    this.pairAt=this.validAt=this.pair=-Infinity;
    this.delay=0;
    this.history=[];
  }
  read(wall){
    const a=this.audio;
    const render=a.currentTime;
    const dt=wall-this.wall;
    if(Number.isFinite(dt)&&dt<=0)return this.output;
    let heard=NaN;
    // The context can be several buffers ahead of the speakers, and the
    // distance can change mid-song (e.g. changing the audio route).
    if(a.getOutputTimestamp){
      let stamp;
      try{stamp=a.getOutputTimestamp()}catch{}
      if(stamp&&stamp.contextTime>0&&stamp.performanceTime>0){
        const elapsed=wall-stamp.performanceTime*.001;
        const projected=stamp.contextTime+elapsed;
        const delay=render-projected;
        if(stamp.contextTime!==this.pair){
          this.pair=stamp.contextTime;
          this.pairAt=wall;
        }
        if(elapsed>=-1.2&&elapsed<.35&&delay>=-.020&&delay<1.25&&wall-this.pairAt<.12){
          heard=Math.min(render,projected);
          this.delay=render-heard;
          this.validAt=wall;
        }
      }
    }
    if(!Number.isFinite(heard)){
      // An occasional stale timestamp should not shift us by a full Bluetooth buffer.
      const reported=Math.min(1.2,Math.max(0,(a.baseLatency||0)+(a.outputLatency||0)));
      heard=render-(wall-this.validAt<1?this.delay:reported);
    }
    if(Number.isFinite(this.output)){
      // Smooth quantum-sized noise, but never integrate game frame deltas.
      // After a late frame jump straight to the position of the audio.
      if(render===this.source&&dt>.04)heard=this.output;
      if(dt<.12&&render>this.source){
        const predicted=this.output+dt;
        const diff=heard-predicted;
        if(Math.abs(diff)<.015)heard=predicted+diff*(1-Math.exp(-dt/.053));
      }
      heard=Math.max(this.output,Math.min(render,heard));
    }
    this.wall=wall; this.output=heard; this.source=render;
    const h=this.history;
    h.push({wall,heard});
    while(h.length>2&&h[1].wall<wall-.8)h.shift();
    return heard;
  }
  time(){
    return this.read(performance.now()*.001)-this.origin;
  }
  frameLead(){
    // Estimate one refresh, discarding pauses and long shader compilations.
    // This lead is for rendering only and never reaches a tap or a hit test.
    const wall=performance.now()*.001, dt=wall-this.lastFrame;
    this.lastFrame=wall;
    if(dt>=.005&&dt<.075)this.lead+=(Math.min(dt,1/30)-this.lead)*.13;
    return this.lead;
  }
  press(stamp){
    const wall=performance.now()*.001;
    if(stamp>1e12)stamp-=performance.timeOrigin;
    const at=stamp>0?Math.min(wall,stamp*.001):wall;
    if(at<this.began||wall-at>.75)return -Infinity;
    const current=this.read(wall);
    // Recover when the pointer went down, including across a late frame.
    const h=this.history;
    for(let i=h.length-2;i>=0;i--){
      const a=h[i],b=h[i+1];
      if(at>=a.wall){
        const u=(at-a.wall)/(b.wall-a.wall);
        return a.heard+(b.heard-a.heard)*u-this.origin;
      }
    }
    return current-(wall-at)-this.origin;
  }
}
if(typeof module!=='undefined'&&module.exports)module.exports=StyleClock;
