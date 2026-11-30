import { icon } from './icons.mjs';
import { dialog, write } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
let notice='',noticeFailed=false;
const command=(data,action,fields={})=>write('presenter-command',{session:data.session,action,...fields});
function jinglePicker(data,reload){
  const ui=dialog('Queue a jingle','The automation engine plays manual jingles at eligible boundaries. This will not interrupt an advertisement or mandatory announcement.',reload);
  const search=el('input'),results=el('div'),status=el('p',undefined,'muted');search.type='search';search.maxLength=200;search.placeholder='Search jingles';search.setAttribute('aria-label','Search jingles');status.setAttribute('role','status');
  let offset=0,serial=0,busy=false;
  async function find(){
    const seq=++serial;results.replaceChildren();status.textContent='Searching…';
    try{const r=await fetch('/api/v1/library?'+new URLSearchParams({kind:'jingle',limit:'30',offset:String(offset),search:search.value}),{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('Unable to retrieve jingles.');const d=await r.json();if(seq!==serial)return;
      for(const a of d.items){const row=el('div',undefined,'picker-row'),add=button('Queue',async()=>{
        if(busy)return;busy=true;++serial;ui.busy(true);try{const result=await command(data,'jingle',{id:a.id});ui.changed();ui.message(result.message);ui.content.inert=true;}catch(e){ui.message(e.message,true);}finally{busy=false;ui.busy(false);}
      });add.disabled=a.quarantined||busy;row.append(el('span',a.title+(a.quarantined?' · Quarantined':'')),add);results.append(row);}
      const nav=el('div',undefined,'row-actions'),prev=button('Previous',()=>{offset=Math.max(0,offset-30);void find();}),next=button('Next',()=>{offset+=30;void find();});prev.disabled=offset===0||busy;next.disabled=!d.hasMore||busy;nav.append(prev,next);results.append(nav);status.textContent=d.items.length?'Select a jingle to queue.':'No matching jingles.';
    }catch(e){if(seq===serial)status.textContent=e.message;}
  }
  const controls=el('div',undefined,'filters');controls.append(search,button('Search',()=>{offset=0;void find();}));search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();offset=0;void find();}});ui.content.append(controls,status,results);void find();
}
const clock=s=>{const n=Math.max(0,Math.floor(s||0));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');};
function wave(peaks,progress=0,style='blue'){
  const canvas=el('canvas',undefined,'studio-wave');canvas.width=512;canvas.height=92;canvas.setAttribute('role','img');canvas.setAttribute('aria-label',peaks?.length?'Measured audio waveform':'Waveform unavailable');
  paintWave(canvas,peaks,progress,style);return canvas;
}
function paintWave(canvas,peaks,progress=0,style='blue'){
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.fillStyle='#f3f4f8';ctx.fillRect(0,0,512,92);ctx.strokeStyle='#dfe2eb';ctx.beginPath();ctx.moveTo(0,46);ctx.lineTo(512,46);ctx.stroke();
  if(peaks?.length){const w=512/peaks.length;for(let i=0;i<peaks.length;i++){const h=Math.max(1,Math.min(1,peaks[i])*86);ctx.fillStyle=i/peaks.length<progress?(style==='gold'?'#9d88db':'#5144c5'):'#c3c6d8';ctx.fillRect(i*w,46-h/2,Math.max(1,w-1),h);}if(progress>0){ctx.fillStyle='#211c3c';ctx.fillRect(Math.min(510,progress*512),0,2,92);}}
  else{ctx.fillStyle='#777b8f';ctx.font='14px Segoe UI';ctx.textAlign='center';ctx.fillText('No decoded waveform',256,50);}
}
function artwork(variant=''){
  const art=el('div',undefined,'track-art '+variant);art.setAttribute('aria-hidden','true');
  const disc=el('div',undefined,'art-disc');disc.append(icon('music'));art.append(disc);return art;
}
function deck(label,d,rate,style){
  const p=el('section',undefined,'studio-deck '+(style==='gold'?'deck-next':'deck-primary')),seconds=(d?.position??0)/rate,total=(d?.frames??0)/rate;
  const heading=el('div',undefined,'deck-heading'),details=el('div',undefined,'deck-detail');
  details.append(el('div',label+' · '+(d?.state??'empty'),'eyebrow'),el('h2',d?.title??'No audio loaded'),el('p',[d?.artist,d?.kind,d?.playlistId].filter(Boolean).join(' · ')||'Waiting for audio','muted'));
  heading.append(artwork(style==='gold'?'next-art':''),details);p.append(heading,wave(d?.waveform,total?Math.min(1,seconds/total):0,style));
  const time=el('div',undefined,'studio-times');time.append(el('strong',clock(seconds)),el('span',total?'−'+clock(Math.max(0,total-seconds))+' remaining':'—','muted'));p.append(time);
  if(d?.trimmedFrames)p.append(el('small','Silence trimmed · '+(d.trimmedFrames/rate).toFixed(1)+' s','trim-note'));
  return p;
}
function meter(label,value){
  const row=el('div',undefined,'studio-meter'),bar=el('meter');bar.min=-60;bar.max=0;bar.low=-36;bar.high=-6;bar.optimum=-12;bar.value=Math.max(-60,Math.min(0,value??-60));bar.setAttribute('aria-label',label+' peak dBFS');row.append(el('strong',label),bar,el('span',Number.isFinite(value)&&value>-60?value.toFixed(1)+' dBFS':'−∞ dBFS','muted'));return row;
}
function studioPanel(data,execute){
  const s=data.studio,root=el('div',undefined,'studio-layout'),left=el('div',undefined,'studio-main'),decks=el('div',undefined,'studio-decks'),rate=s?.sampleRate??48000;
  const first=s?.outgoing??s?.current,second=s?.outgoing?s.current:s?.next;
  decks.append(deck(s?.outgoing?'OUTGOING':'NOW PLAYING',first,rate,'blue'),deck(s?.outgoing?'INCOMING':'UP NEXT',second,rate,'gold'));left.append(decks);
  const mix=el('section',undefined,'panel studio-mixer'),head=el('div',undefined,'studio-section-head');head.append(el('h2','Audio mixer'),el('span',s?'Engine state: '+s.phase:'Waiting for playout','muted studio-phase'));mix.append(head);
  const live=s?.meter&&Date.now()-s.meter.at<2500?s.meter:null;
  const scope=wave(live?.scope,1);scope.classList.add('studio-scope');mix.append(meter('L',live?.leftDb),meter('R',live?.rightDb),scope);
  if(s?.transition){const p=el('progress',undefined,'crossfade-progress');p.max=s.transition.frames;p.value=s.transition.position;p.setAttribute('aria-label','Active crossfade progress');mix.append(el('p','Crossfading · '+(s.transition.frames/rate).toFixed(1)+' seconds'),p);}
  const g=s?.masterGainDb??0,f=s?.musicFade??4;
  const gain=el('input');gain.type='range';gain.min='-30';gain.max='0';gain.step='1';gain.value=g;gain.disabled=!s;gain.setAttribute('aria-label','Master volume in decibels');
  const gainLabel=el('strong',g+' dB');gain.addEventListener('input',()=>{gainLabel.textContent=gain.value+' dB';});gain.addEventListener('change',()=>{gain.blur();void execute('master-gain',{gainDb:Number(gain.value)});});
  const fade=el('select');fade.setAttribute('aria-label','Music crossfade duration');for(let i=0;i<=5;i++){const o=el('option',i===0?'Off':i+' sec');o.value=i;fade.append(o);}fade.value=String(f);fade.disabled=!s;fade.addEventListener('change',()=>{fade.blur();void execute('crossfade',{seconds:Number(fade.value)});});
  const gainRow=el('label',undefined,'mixer-control'),fadeRow=el('label',undefined,'mixer-control');gainRow.append(icon('volume-2'),el('span','Master'),gain,gainLabel);fadeRow.append(icon('shuffle'),el('span','Crossfade'),fade);
  const controls=el('div',undefined,'mixer-controls');controls.append(gainRow,fadeRow);mix.append(controls,el('small','Live adjustments apply to this session. Save the default fade in Audio settings.','muted'));left.append(mix);root.append(left);
  const queue=el('section',undefined,'panel studio-playlist'),p=data.playlist,qhead=el('div',undefined,'studio-section-head');qhead.append(el('h2',p?.id??'Active playlist'),el('span',p?p.total+' songs':'0 songs','playlist-count'));queue.append(qhead);
  queue.append(el('p',p?(p.shuffle?'Shuffle rotation':'Configured order')+' · Prepared next item is shown on the left.':'Configure a playlist to get started.','muted'));
  if(p){const list=el('ol',undefined,'studio-queue');for(const [i,a] of p.tracks.entries()){
    const row=el('li'),active=a.id===s?.current?.assetId,next=a.id===s?.next?.assetId,number=el('span',String(i+1).padStart(2,'0'),'track-index'),meta=el('span',undefined,'track-meta');
    if(active){row.className='track-playing';number.replaceChildren(icon('activity'));}
    else if(next){row.className='track-next';number.replaceChildren(icon('skip-forward'));}
    meta.append(el('strong',a.title),el('small',a.artist||'Music'));row.append(number,meta,el('span',active?'Playing':next?'Up next':clock(a.durationSeconds),'track-duration'));list.append(row);
  }queue.append(list);if(p.total>p.tracks.length)queue.append(el('small','Showing first '+p.tracks.length+' songs. View the full list in Playlists.','muted'));}
  else{const empty=el('div',undefined,'playlist-empty');empty.append(icon('list'),el('p','No active playlist'));queue.append(empty);}
  const link=el('a','Manage playlists','text-link');link.href='#playlists';queue.append(link);root.append(queue);return root;
}
function playerBar(data,skip,toggle){
  const s=data.studio,d=s?.current,rate=s?.sampleRate??48000,total=(d?.frames??0)/rate,elapsed=(d?.position??0)/rate;
  const bar=el('section',undefined,'player-bar'),track=el('div',undefined,'player-track'),meta=el('div',undefined,'player-meta');
  meta.append(el('strong',d?.title??'No audio playing'),el('small',d?.artist||d?.playlistId||'Local station'));track.append(artwork('mini-art'),meta);
  const transport=el('div',undefined,'player-transport');transport.append(toggle,skip);
  const timeline=el('div',undefined,'player-timeline'),progress=el('progress',undefined,'player-progress');progress.max=1;progress.value=total?Math.min(1,elapsed/total):0;progress.setAttribute('aria-label','Current song progress');
  timeline.append(el('span',clock(elapsed),'player-elapsed'),progress,el('span',total?clock(total):'—','player-total'));
  const status=el('span',data.connected?'Local output':'Offline','player-output');status.prepend(icon('headphones'));bar.append(track,transport,timeline,status);return bar;
}
// The metadata render is separate from the lightweight audio telemetry loop.
const instances=new WeakMap();
const identity=d=>d?[d.assetId,d.playbackId,d.state,d.frames,d.waveform?.length??0]:null;
function structuralKey(d){
  const s=d.studio;
  return JSON.stringify([d.connected,d.session,d.launchId,d.lifecycle,d.current,d.microphone,d.queued,d.blocked,d.playlist,s&&[identity(s.current),identity(s.outgoing),identity(s.next),!!s.transition,s.masterGainDb,s.musicFade],notice,noticeFailed]);
}
const deckIdentity=d=>d?JSON.stringify([d.assetId,d.playbackId,d.frames]):'null';
function decksFor(s){return [s?.outgoing??s?.current,s?.outgoing?s.current:s?.next];}
function updateTelemetry(root,original,s,connected){
  const [a,b]=decksFor(s),[oa,ob]=decksFor(original);
  const panels=root.querySelectorAll('.studio-deck');
  [a,b].forEach((d,i)=>{
    const old=[oa,ob][i],panel=panels[i];
    if(!panel||!d||!old||deckIdentity(d)!==deckIdentity(old))return;
    const rate=s.sampleRate||48000,elapsed=d.position/rate,total=(d.frames??0)/rate,progress=total?Math.max(0,Math.min(1,elapsed/total)):0;
    const canvas=panel.querySelector('canvas'),pixel=Math.floor(progress*512);
    if(canvas.dataset.pixel!==String(pixel)){paintWave(canvas,old.waveform,progress,i?'gold':'blue');canvas.dataset.pixel=String(pixel);}
    panel.querySelector('.studio-times strong').textContent=clock(elapsed);
    panel.querySelector('.studio-times span').textContent=total?'−'+clock(Math.max(0,total-elapsed))+' remaining':'—';
  });
  const phase=root.querySelector('.studio-phase');
  phase.textContent=!connected?'Live telemetry disconnected':s?'Engine state: '+s.phase:'Waiting for playout telemetry';
  const sample=connected&&s?.meter&&Date.now()-s.meter.at<1200?s.meter:null;
  root.querySelectorAll('.studio-meter').forEach((row,i)=>{const value=i?sample?.rightDb:sample?.leftDb;row.querySelector('meter').value=Math.max(-60,Math.min(0,value??-60));row.querySelector('span').textContent=Number.isFinite(value)&&value>-60?value.toFixed(1)+' dBFS':'−∞ dBFS';});
  paintWave(root.querySelector('.studio-scope'),sample?.scope,1);
  const now=s?.current,oldNow=original?.current,player=root.querySelector('.player-progress');
  if(player&&now&&oldNow&&deckIdentity(now)===deckIdentity(oldNow)){const rate=s.sampleRate||48000,elapsed=now.position/rate,total=(now.frames??0)/rate;player.value=total?Math.min(1,elapsed/total):0;root.querySelector('.player-elapsed').textContent=clock(elapsed);root.querySelector('.player-total').textContent=total?clock(total):'—';}
  const progress=root.querySelector('.crossfade-progress');
  if(progress&&s?.transition){progress.max=s.transition.frames;progress.value=s.transition.position;}
}
function startLiveUpdates(view,instance,reload){
  let stopped=false,metadataInFlight=false,lastMetadata=0,timer;
  const root=instance.root;
  const active=()=>!stopped&&root.isConnected&&instances.get(view)===instance;
  const read=async path=>{const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(1500)});if(r.status===401){location.replace('/login');throw Error('Session expired');}if(!r.ok)throw Error('Studio request failed');return r.json();};
  const editing=()=>root.contains(document.activeElement)&&document.activeElement?.matches('input[type=range],select');
  const metadata=async()=>{
    if(!active()||metadataInFlight||root.dataset.presenterBusy||editing()||document.querySelector('dialog[open]'))return;
    metadataInFlight=true;lastMetadata=performance.now();
    try{const d=await read('/api/v1/presenter');if(active()&&!root.dataset.presenterBusy&&!editing()&&!document.querySelector('dialog[open]'))renderPresenter(view,d,reload);}
    catch{}finally{metadataInFlight=false;}
  };
  async function tick(){
    if(!active())return;
    if(document.hidden){timer=setTimeout(tick,500);return;}
    const began=performance.now();
    try{
      const d=await read('/api/v1/studio-telemetry');
      if(!active())return;
      instance.apply(d.session===instance.session?d.studio:null,d.connected&&d.session===instance.session);
      const incoming=d.studio;
      const different=d.connected!==instance.connected||d.session!==instance.session||JSON.stringify(decksFor(incoming).map(deckIdentity))!==JSON.stringify(decksFor(instance.original).map(deckIdentity))||!!incoming?.transition!==!!instance.original?.transition;
      if(performance.now()-lastMetadata>1000||different&&performance.now()-lastMetadata>250)void metadata();
    }catch{if(active())instance.apply(null,false);if(performance.now()-lastMetadata>1000)void metadata();}
    finally{if(active())timer=setTimeout(tick,Math.max(20,100-(performance.now()-began)));}
  }
  instance.stop=()=>{stopped=true;clearTimeout(timer);};
  void tick();
}
export function renderPresenter(view,data,reload){
  const signature=structuralKey(data),previous=instances.get(view);
  if(previous?.root.isConnected&&previous.signature===signature){previous.apply(data.studio,data.connected);return;}
  previous?.stop?.();
  const root=el('div',undefined,'studio-root'),section=el('section',undefined,'transport-card'),current=data.current,mic=data.microphone??{},life=data.lifecycle??{};
  const feedback=el('p',notice,noticeFailed?'bad':'muted');feedback.setAttribute('role','status');root.append(feedback);
  async function execute(action,fields={}){
    if(root.dataset.presenterBusy)return;
    root.dataset.presenterBusy='true';const before=new Map([...root.querySelectorAll('button,input,select')].map(b=>[b,b.disabled]));for(const b of before.keys())b.disabled=true;
    feedback.textContent='Sending command…';
    try{const r=await command(data,action,fields);notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}
    finally{delete root.dataset.presenterBusy;for(const [b,disabled] of before)b.disabled=disabled;feedback.textContent=notice;feedback.className=noticeFailed?'bad':'muted';reload();}
  }
  const phase=life.phase??(data.connected?'running':'stopped'),online=phase==='running'||phase==='external',pending=['starting','connecting','stopping'].includes(phase);
  const title={running:data.blocked?'Playout blocked':'On air locally',external:data.blocked?'Playout blocked':'On air locally',starting:'Starting station',connecting:'Connecting audio',stopping:'Stopping station',stopped:'Ready to go on air',failed:'Playout failed','recovery-required':'Recovery required'}[phase]??'Station status';
  const info=el('div',undefined,'transport-info'),symbol=el('div',undefined,'transport-symbol');symbol.append(icon('radio'));
  const copy=el('div',undefined,'transport-copy'),label=el('div',undefined,'transport-label'),indicator=el('span',online?(data.blocked?'BLOCKED':'ON AIR'):pending?'PLEASE WAIT':'OFF AIR',online&&!data.blocked?'air-state active':'air-state');
  label.append(indicator,el('span','Local playout','muted'));copy.append(label,el('h2',title),el('p',life.configured===false?'Create a playlist and fallback or schedule first.':online?(data.blocked?'Repair the unavailable mandatory media.':'Audio automation running · TikTok not connected.'):'TikTok streaming is not connected.','muted'));info.append(symbol,copy);
  const skip=button('Skip song',()=>void execute('skip',{playbackId:current.playbackId}));skip.className='player-skip';skip.dataset.icon='skip-forward';skip.disabled=!data.connected||current?.kind!=='music';
  async function lifecycleCommand(action,body){
    if(root.dataset.presenterBusy)return;root.dataset.presenterBusy='true';
    const controls=[...root.querySelectorAll('button,input,select')],before=controls.map(b=>b.disabled);controls.forEach(b=>b.disabled=true);feedback.textContent=action==='station-start'?'Starting station…':'Stopping station…';
    try{const r=await write(action,body);notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}finally{delete root.dataset.presenterBusy;controls.forEach((b,i)=>b.disabled=before[i]);feedback.textContent=notice;feedback.className=noticeFailed?'bad':'muted';reload();}
  }
  const startButton=button('Start station',()=>void lifecycleCommand('station-start',{}));startButton.className='station-action start-action';startButton.dataset.icon='play';startButton.disabled=life.canStart===false||data.connected||pending;
  const stopButton=button('Stop station',()=>{const ui=dialog('Stop playout','Stop the current local station? Incomplete audio is not counted as completed.',reload);const b=button('Stop station',async()=>{ui.busy(true);try{const r=await write('station-stop',{launchId:life.launchId??data.launchId,session:life.session??data.session});ui.message(r.message);ui.changed();b.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(b);});stopButton.className='station-action stop-action';stopButton.dataset.icon='square';stopButton.disabled=life.canStop===false||(!data.connected&&!life.managed);
  const transport=el('div',undefined,'transport-actions'),primary=online||life.managed?stopButton:startButton;transport.append(primary);section.append(info,transport);
  const mini=button('',()=>primary.click());mini.className='player-toggle'+(primary===stopButton?' is-stop':'');mini.dataset.icon=primary===stopButton?'square':'play';mini.disabled=primary.disabled;mini.setAttribute('aria-label',primary===stopButton?'Stop local playout':'Start local playout');mini.title=mini.getAttribute('aria-label');
  const microphones=el('section',undefined,'panel');microphones.append(el('h2','Microphone'),el('p',mic.available?(mic.muted?'Muted':'Enabled during music only'):'Microphone unavailable',mic.available&&!mic.muted?'good':'muted'),el('p','Gain: '+(mic.gainDb??0)+' dB. Adverts, introductions and jingles remain protected.','muted'));
  const actions=el('div',undefined,'row-actions'),toggle=button(mic.muted?'Enable microphone':'Mute microphone',()=>void execute('mute',{muted:!mic.muted})),minus=button('−1 dB',()=>void execute('gain',{gainDb:Math.max(-24,mic.gainDb-1)})),plus=button('+1 dB',()=>void execute('gain',{gainDb:Math.min(18,mic.gainDb+1)}));toggle.disabled=!data.connected||!mic.available;minus.disabled=!data.connected||!mic.available||mic.gainDb<=-24;plus.disabled=!data.connected||!mic.available||mic.gainDb>=18;actions.append(toggle,minus,plus);microphones.append(actions);
  const jingles=el('section',undefined,'panel'),queue=button('Queue jingle',()=>jinglePicker(data,reload));queue.disabled=!data.connected||data.blocked||data.queued.length>=32;jingles.append(el('h2','Manual jingle queue'),queue,el('p','Queued requests: '+data.queued.length+' / 32','muted'));for(const a of data.queued)jingles.append(el('p',a.title));if(!data.queued.length)jingles.append(el('p','No manual jingles queued.','muted'));
  const extras=el('div',undefined,'studio-extras');extras.append(microphones,jingles);root.append(section,studioPanel(data,execute),extras,playerBar(data,skip,mini));view.replaceChildren(root);
  const instance={root,signature,session:data.session,connected:data.connected,original:data.studio,apply:(s,connected)=>updateTelemetry(root,data.studio,s,connected)};
  instances.set(view,instance);startLiveUpdates(view,instance,reload);
}
