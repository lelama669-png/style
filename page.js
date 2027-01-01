'use strict';
(()=>{
const $=id=>document.getElementById(id), cfg=window.stylePack, canvas=$('canvas');
const chapters=['赴秀之夜','流光秀场','散场夜车','消防梯','中央车站','日照曼哈顿','时代广场','高线公园','帝国大厦','布鲁克林大桥','自由女神像','洛克菲勒中心','东河夜雨','破晓归途'];
const cueIn=0, at=[], end=231;
const portrait=matchMedia('(max-aspect-ratio:6/5)'), mobile=matchMedia('(pointer:coarse)').matches;
const scenes=['home','countdown','running','paused','lost','finish','loading'];
const get=(k,o)=>{try{return localStorage.getItem('style.1.'+k)??o}catch{return o}};
const set=(k,v)=>{try{localStorage.setItem('style.1.'+k,v)}catch{}};
const icon=(id,name,label)=>{const el=$(id);el.querySelector('use').setAttribute('href','#i-'+name);el.title=label;el.setAttribute('aria-label',label)};
const beat=60/95;
let tail,audio, buffer, source, volume, transport, entry=0, anchor=0, taps=[], queued='', safeAt=0;
let game,ready=false,warmed=false,fatal=false,mode=0,scene='home',automatic=false,loop=false;
let panel='',timer,fallback,old=-1,part=-1,prevFocus, audioReady=false;
let offset=Number(get('shift',0)), muted=get('mute','0')==='1',lyrics=Number(get('lyrics',0)),lite=get('lite',mobile?'1':'0')==='1';
const stamp=t=>{const k=Math.max(0,Math.floor(t-cueIn+.0001));return Math.floor(k/60)+':'+String(k%60).padStart(2,'0')};
if(!Number.isFinite(offset)||offset< -250||offset>350)offset=0;
if(!Number.isInteger(lyrics)||lyrics<0||lyrics>3)lyrics=0;
const home=()=>scene==='home', active=()=>mode===1||mode===2;
function unlock(){
 if(audio&&audio.state!=='running')audio.resume().catch(()=>{});
}
function silence(){
 if(source){try{source.stop()}catch{}source.disconnect();source=null}if(tail){tail.disconnect();tail=null}
 taps.length=0;
}
function sound(){
 if(volume)volume.gain.value=muted?0:.88;
 if(game&&warmed)command(muted?'sfxOff':'sfxOn');
 icon('sound',muted?'mute':'audio',muted?'打开声音':'静音');
 if($('audioChoice'))$('audioChoice').textContent=muted?'已静音':'开启';
}
function toggleSound(){unlock();muted=!muted;set('mute',+muted);sound()}
$('sound').onclick=toggleSound;sound();
function fail(s){
 if(fatal)return;fatal=true;clearTimeout(fallback);clearTimeout(timer);silence();closePanel();
 $('rotate').hidden=true;$('hud').hidden=true;$('cover').hidden=false;$('actions').hidden=false;
 $('progress').hidden=false;$('fill').hidden=true;$('goLabel').textContent='重新载入';$('go').disabled=false;$('go').onclick=()=>location.reload();
 $('watch').disabled=$('practice').disabled=true;$('progress').textContent=s;
}
function watch(){clearTimeout(fallback);fallback=setTimeout(()=>fail('加载时间过长，请检查网络后重试。'),180000)}
function progress(v){
 if(fatal||ready)return;
 watch();
 const n=Math.max(old,Math.round(Math.min(98,v*99)));
 if(old===n)return;
 old=n;$('fill').style.width=n+'%';$('goLabel').textContent='载入中　'+n+'%';
 $('progress').textContent=n<85?'正在载入音乐与场景':'正在准备首个场景，请稍候';
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const received=new Map();
let engine=0,expected=0,lastWatch=0;
function downloadProgress(file,n){
 if(fatal||ready)return;
 if(file)received.set(file,n);
 if(!expected)expected=cfg.audio[1]+cfg.chunks.reduce((a,item)=>a+item[1],0);
 const bytes=Array.from(received.values()).reduce((a,z)=>a+z,0);
 const v=.01+.84*bytes/expected+.14*engine;
 const now=performance.now();
 if(Math.round(v*99)>old||now-lastWatch>2000){lastWatch=now;progress(v)}
}
// Reset the timeout when the response is moving. Keep a partial download for
// the next request when the host supports byte ranges, and always check its hash.
async function partBytes([file,size,sha]){
 const data=new Uint8Array(size);
 let used=0,error;
 for(let i=0;i<3;i++){
   const abort=new AbortController();
   let timeout;
   const alive=()=>{
     clearTimeout(timeout);
     timeout=setTimeout(()=>abort.abort(),60000);
     downloadProgress(file,used);
   };
   try{
     alive();
     const headers=used?{Range:'bytes='+used+'-'}:{};
     const res=await fetch(file,{headers,credentials:'same-origin',signal:abort.signal,cache:i?'reload':'default'});
     if(!res.ok){
       if(res.status===416)used=0;
       throw Error('HTTP '+res.status);
     }
     if(res.status===206){
       if(!(res.headers.get('Content-Range')||'').startsWith('bytes '+used+'-')){
         used=0;throw Error('分段数据不匹配');
       }
     }else used=0;
     if(res.body&&res.body.getReader){
       const reader=res.body.getReader();
       for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          if(used+value.length>size){used=0;throw Error('文件大小不匹配')}
          data.set(value,used);used+=value.length;alive();
       }
     }else{
       const bytes=new Uint8Array(await res.arrayBuffer());
       data.set(bytes,used);used+=bytes.length;alive();
     }
     if(used!==size)throw Error('下载不完整');
     if(crypto.subtle){
       const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('');
       if(hash!==sha){used=0;throw Error('数据错误')}
     }
     return data;
   }catch(e){
     error=e;
     if(used>=size)used=0;
     abort.abort();
     if(i<2)await delay((i+1)*500);
   }finally{clearTimeout(timeout)}
 }
 throw error;
}
async function soloFetch(url,options){
 const total=cfg.chunks.reduce((v,c)=>v+c[1],0);
 let loaded=0;
 function emit(type){options.onProgress({type,total,loaded,lengthComputable:true})}
 try{
   const pieces=await Promise.all(cfg.chunks.map(async p=>{const data=await partBytes(p);loaded+=data.length;emit('progress');return data}));
   const zip=new Blob(pieces);
   const native=typeof DecompressionStream==='function';
   const raw=native?await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():await zip.arrayBuffer();
   if(native&&raw.byteLength!==cfg.raw)throw Error('展开失败');
   emit('load');return {parsedBody:new Uint8Array(raw)};
 }catch(e){fail('关卡资源未完整载入，请检查网络。');throw e}
}
function command(action){
 if(!game||fatal)return;
 try{game.SendMessage('Style','WebPlay',action)}
 catch(e){console.error(e);fail('场景启动失败，请重试。')}
}
function onReady(){
 if(ready||!game||!warmed||!audioReady||fatal)return;
 clearTimeout(fallback);ready=true;
 $('fill').hidden=true;$('goLabel').textContent='开始游戏';
 $('go').disabled=$('watch').disabled=$('practice').disabled=false;$('progress').hidden=true;
 command('lyrics'+lyrics);sound();
 if(queued)launch(queued);
}
function setMode(m,t,turns,perfect,retries,chapter,fall,collected,best){
 mode=m;scene=scenes[m];document.body.dataset.scene=scene;
 clearTimeout(timer);closePanel();
 $('cover').hidden=$('actions').hidden=!home();
 $('hud').hidden=!active();$('count').hidden=m!==1;
 if(m===0){
   $('score').hidden=$('bar').hidden=false;
   $('turnHint').hidden=true;
   silence();$('rotate').hidden=!queued||!portrait.matches;automatic=loop=false;
   warmed=true;queueMicrotask(onReady);return;
 }
 $('turnHint').hidden=m!==1;
 if(m===1)$('turnHint').textContent=mobile?'轻触画面转弯':'单击或按空格转弯';
 if(m===4){
   taps.length=0;
   if(tail){
      const ramp=Float32Array.from({length:101},(_,i)=>(1+Math.cos(i*Math.PI/100))/2);
      tail.gain.setValueCurveAtTime(ramp,audio.currentTime,5);
   }
   safeAt=performance.now()+530;
   timer=setTimeout(()=>openPanel('lost',fall?'踏空了':'撞上了',
     '<p class="msg">'+chapters[chapter]+'　·　'+stamp(t)+'　·　已过 '+turns+' 弯</p>'+mainButton('retry',loop?'本段重练':'从存档点继续')+alt('new','从头开始')+alt('home','回到首页')),920);
 }else if(!active())silence();
 if(m===3)settings();
 if(m===5){
   safeAt=performance.now()+1500;
   timer=setTimeout(()=>openPanel('end',automatic?'演示结束':'通关',
     '<p class="msg">'+(automatic?'本次演示走过 '+perfect+' 个弯':turns+' 弯　·　'+perfect+' 次精准<br>最佳连击 '+best+'　·　收集 '+collected+' / 14　·　续关 '+retries+' 次')+'</p>'+mainButton('new','再玩一次')+alt('home','回到首页')),1560);
 }
 if(active())setTimeout(()=>{if(active()&&(document.hidden||portrait.matches))pause()},0);
}
function report(m,t,turns,perfect,retries,chapter,fall,collected,best){
 if(fatal)return;
 if(part!==chapter || m!==mode){
    $('chapter').textContent=(automatic?'演示　':loop?'练习　':'')+String(chapter+1).padStart(2,'0')+'　'+chapters[chapter];
 }
 $('chapter').hidden=m===2&&!automatic&&!loop;
 $('turns').textContent=turns+' / 490';
 $('bar').style.transform='scaleX('+Math.min(1,t/end)+')';
 part=chapter;
 if(!warmed||m!==mode)setMode(m,t,turns,perfect,retries,chapter,fall,collected,best);
}
function schedule(cue,from,next,demo){
 silence();unlock();
 entry=from;anchor=next;automatic=!!demo;
 const delaySec=automatic?0:offset/1000;
 const start=audio.currentTime+.07;
 transport.reset(start,cue);
 const sample=cue-cueIn+delaySec;
 source=audio.createBufferSource();source.buffer=buffer;tail=audio.createGain();tail.connect(volume);source.connect(tail);
 source.start(start+Math.max(0,-sample),Math.max(0,sample));
}
function time(){return transport.time()}
function countFrame(){
 if(mode!==1)return;
 
 const remaining=(anchor-time())/beat;
 const txt=String(Math.max(1,Math.min(4,Math.ceil(remaining-.003))));
 if($('count').textContent!==txt)$('count').textContent=txt;
 requestAnimationFrame(countFrame);
}
window.styleLevel={mark(i,t){at[i]=t},fault(){fail("关卡初始化失败，请刷新页面重试。")},get lite(){return lite},schedule,report(m,...args){
 const prior=mode;report(m,...args);
 if(m===1&&prior!==1)requestAnimationFrame(countFrame)
},time,lead:()=>transport.frameLead(),press(until){return taps.length&&taps[0]<=until?taps.shift():-1}};
function setTurn(e){
 if(panel||!ready||fatal||portrait.matches||document.hidden)return;
 
 if(mode===4&&performance.now()>safeAt){unlock();command('retry');return}
 if(mode===5&&performance.now()>safeAt){command('home');return}
 if((mode!==2&&mode!==1)||automatic)return;
 const t=transport.press(e.timeStamp);
 if(t>=entry&&taps.length<128){
   let i=taps.length;
   while(i&&taps[i-1]>t)i--;
   taps.splice(i,0,t);
 }
}
canvas.addEventListener('pointerdown',e=>{if(e.button===0){e.preventDefault();setTurn(e)}});
canvas.oncontextmenu=e=>e.preventDefault();
function pause(){if(active())command('pause')}
function launch(action){
 if(fatal)return;
 unlock();closePanel();
 if(!ready||portrait.matches){
   queued=action;
   if(portrait.matches){$('rotate').hidden=false;$('rotate').title='轻触取消'}
   else {$('progress').textContent='准备好后将自动开始'}
   return
 }
 queued='';$('rotate').hidden=true;
 automatic=action.startsWith('demo:');loop=action.startsWith('loop:');
 part=-1;
 $('cover').hidden=$('actions').hidden=true;
 canvas.focus({preventScroll:true});command(action)
}
$('go').onclick=()=>launch('play:0');$('watch').onclick=()=>launch('demo:0');$('pause').onclick=pause;
function orient(){
 if(portrait.matches){
    if(active()){pause();$('rotate').hidden=false}
    else if(!home()&&!panel)$('rotate').hidden=false;
 }else{
    $('rotate').hidden=true;
    if(queued&&ready)launch(queued);
 }
}
$('rotate').onclick=()=>{queued='';$('rotate').hidden=true};
portrait.addEventListener?.('change',orient);
document.addEventListener('visibilitychange',()=>{if(document.hidden){pause();if(mode===4)silence()}});
window.addEventListener('pagehide',pause);
const mainButton=(action,text)=>'<button class="primary" data-act="'+action+'">'+text+'</button>';
const alt=(action,text)=>'<button class="alt" data-act="'+action+'">'+text+'</button>';
function openPanel(kind,heading,markup){
 if(!panel)prevFocus=document.activeElement;
 panel=kind;$('overlay').hidden=false;$('subject').textContent=heading;$('details').innerHTML=markup;
 $('cover').inert=$('actions').inert=$('hud').inert=true;$('paper').scrollTop=0;
 $('back').hidden=kind==='lost'||kind==='end';
 ($('details').querySelector('button.selected,button.primary')||$('back')).focus({preventScroll:true})
}
function closePanel(){
 if(!panel)return;
 panel='';$('overlay').hidden=true;$('cover').inert=$('actions').inert=$('hud').inert=false;
 (home()?prevFocus:canvas)?.focus({preventScroll:true})
}
function back(){
 if(mode===3){if(!portrait.matches){unlock();command('resume')}else $('rotate').hidden=false}
 else if(mode===4||mode===5)command('home');else closePanel()
}
$('back').onclick=back;
function guide(){
 openPanel('guide','玩法说明','<div class="guide"><p>看准弯心，轻点画面或按空格、Z、X 转向。倒数结束后马上迎来第一个弯，注意避开路障。</p><p>失误后可从最近的检查点继续。想单练一段，可在「章节练习」中选一章循环挑战，或从那里开始演示。</p><p>点右上角暂停，或按 P 键，可调整中英字幕、画质和音频偏移。</p></div>'+mainButton('back','知道了'))
}
$('help').onclick=guide;
let choice=0;
function practice(){
 openPanel('sections','章节练习','<div class="grid">'+chapters.map((n,i)=>'<button data-act="section" data-num="'+i+'" class="'+(choice===i?'selected':'')+'" aria-pressed="'+(choice===i)+'">'+n+'<small>'+stamp(at[i])+'</small></button>').join('')+'</div>'+mainButton('loop','循环练习')+alt('demo','从此处演示'));
}
$('practice').onclick=practice;
function settings(){
 const row=(title,action,id,text)=>'<div class="setting">'+title+'<button id="'+id+'" data-act="'+action+'">'+text+'</button></div>';
 openPanel('pause','暂停',row('声音','sound','audioChoice',muted?'已静音':'开启')+row('歌词','lyrics','subChoice',['中英双语','中文','English','关闭'][lyrics])+row('画质','lite','qualityChoice',lite?'流畅':'精致')+
 '<div class="setting">音频偏移<span><button data-act="minus" aria-label="减少五毫秒">−</button><span id="shift">'+offset+' ms</span><button data-act="plus" aria-label="增加五毫秒">＋</button></span></div>'+mainButton('resume','继续')+alt('restart','重新开始')+alt('home','回到首页'))
}
function captions(){lyrics=(lyrics+1)%4;set('lyrics',lyrics);command('lyrics'+lyrics);if($('subChoice'))$('subChoice').textContent=['中英双语','中文','English','关闭'][lyrics]}
function quality(){lite=!lite;set('lite',+lite);command('quality');if($('qualityChoice'))$('qualityChoice').textContent=lite?'流畅':'精致'}
$('details').onclick=e=>{
 const trg=e.target.closest('button');if(!trg)return;
 const action=trg.dataset.act;
 if(action==='section'){
   choice=Number(trg.dataset.num);
   for(const button of $('details').querySelectorAll('.grid button')){
      button.classList.toggle('selected',button===trg);button.setAttribute('aria-pressed',button===trg)
   }
 }else if(action==='back'||action==='resume')back();
 else if(action==='loop'||action==='demo')launch(action+':'+choice);
 else if(action==='home')command('home');
 else if(action==='new')launch('play:0');
 else if(action==='sound')toggleSound();
 else if(action==='lyrics')captions();
 else if(action==='lite')quality();
 else if(action==='minus'||action==='plus'){
    offset=Math.max(-250,Math.min(350,offset+(action==='plus'?5:-5)));
    set('shift',offset);$('shift').textContent=offset+' ms';
 }else if(action==='restart')launch('play:0');else if(action==='retry'){unlock();command('retry')}
};
window.addEventListener('blur',()=>{if(active())pause()});
$('overlay').onclick=e=>{if(e.target===$('overlay')&&home())closePanel()};
const root=document.documentElement;
const full=root.requestFullscreen||root.webkitRequestFullscreen;
if(full&&(document.fullscreenEnabled||document.webkitFullscreenEnabled)){
 $('wide').hidden=false;
 $('wide').onclick=async()=>{
    try{if(document.fullscreenElement||document.webkitFullscreenElement)await(document.exitFullscreen||document.webkitExitFullscreen).call(document);else await full.call(root)}
    catch(e){console.warn(e)}
 };
 function iconFull(){const yes=document.fullscreenElement||document.webkitFullscreenElement;icon('wide',yes?'small':'screen',yes?'退出全屏':'全屏')}
 document.addEventListener('fullscreenchange',iconFull);document.addEventListener('webkitfullscreenchange',iconFull)
}
window.addEventListener('keydown',e=>{
 if(e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
 const k=e.code;
 if(k==='Escape'&&!$('rotate').hidden){$('rotate').click();return}
 if(panel){
    if(mode===4&&['Space','Enter','KeyZ','KeyX'].includes(k)&&(!e.target.closest('button')||e.target.dataset.act==='retry')){e.preventDefault();unlock();command('retry');return}
    if((mode===4||mode===5)&&k==='KeyR'){e.preventDefault();launch('play:0');return}
    if(k==='Escape'||k==='KeyP'&&mode===3){e.preventDefault();back()}
    else if(k==='Tab'){
       const targets=[...$('paper').querySelectorAll('button:not([hidden])')];
       const i=targets.indexOf(document.activeElement);
       e.preventDefault();targets[(i+(e.shiftKey?-1:1)+targets.length)%targets.length].focus();
    }
    return
 }
 if(home()){
   if(e.target.closest('button')&&k==='Enter')return;
   if(k==='KeyA'&&ready)launch('demo:0');
   else if((k==='Space'||k==='Enter')&&ready&&!e.target.closest('button')){e.preventDefault();launch('play:0')}
   return;
 }
 if(k==='Escape'||k==='KeyP'){e.preventDefault();pause()}
 else if(['Space','KeyZ','KeyX','Enter'].includes(k)){e.preventDefault();setTurn(e)}
 else if(k==='KeyL')captions();
 else if(k==='KeyR')launch('play:0');
 else if(k==='Home')command('home');
 else if(k==='KeyH')$('score').hidden=$('bar').hidden=!$('score').hidden;
 else if(automatic&&mode===2&&['ArrowLeft','ArrowRight'].includes(k)){
    const i=at.reduce((p,t,j)=>time()>=t?j:p,0);
    launch('demo:'+Math.min(at.length-1,Math.max(0,i+(k==='ArrowRight'?1:-1))));
 }
});
async function start(){
 try{
    if(!cfg||!window.WebAssembly||!(window.AudioContext||window.webkitAudioContext))return fail('请使用支持 WebGL 2 与网页音频的浏览器。');
    const test=document.createElement('canvas').getContext('webgl2');
    if(!test)return fail('请打开浏览器硬件加速，或用支持 WebGL 2 的浏览器。');
    test.getExtension('WEBGL_lose_context')?.loseContext();
    audio=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
    transport=new StyleClock(audio);
    volume=audio.createGain();volume.connect(audio.destination);sound();
    audio.onstatechange=()=>{if((audio.state==='interrupted'||audio.state==='suspended')&&active())pause()};
    progress(.01);
    const music=(async()=>{
       const track=await partBytes(cfg.audio);
       buffer=await audio.decodeAudioData(track.buffer);
       if(Math.abs(buffer.duration-end)>.13)throw Error('音轨长度不匹配');
       audioReady=true;onReady()
    })();
    const player=(async()=>{
       await new Promise((ok,err)=>{const s=document.createElement('script');s.src=cfg.loader;s.onload=ok;s.onerror=err;document.head.appendChild(s)});
       const area=Math.max(1,innerWidth*innerHeight), cap=mobile?600000:1440000;
       const ratio=Math.min(devicePixelRatio||1,mobile?1.55:2,Math.sqrt(cap/area));
       game=await createUnityInstance(canvas,{
         companyName:'Night City',productName:'Style',productVersion:'1.0',
         dataUrl:cfg.data,frameworkUrl:cfg.framework,codeUrl:cfg.code,
         streamingAssetsUrl:'StreamingAssets',devicePixelRatio:ratio,soloFetch,
         showBanner(txt,type){if(type==='error'){console.error(txt);fail('场景初始化失败，请重试。')}else console.warn(txt)}
       },v=>{engine=v;downloadProgress()});
       onReady();
    })();
    await Promise.all([music,player]);
 }catch(err){console.error(err);fail('载入失败，请检查网络并重试。')}
}
canvas.addEventListener('webglcontextlost',()=>fail('浏览器释放了图形资源，请重新载入。'));
start();
})();
