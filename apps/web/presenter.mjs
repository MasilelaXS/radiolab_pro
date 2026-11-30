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
  const ctx=canvas.getContext('2d');if(!ctx)return canvas;
  ctx.fillStyle='#10151d';ctx.fillRect(0,0,512,92);ctx.strokeStyle='#343e4d';ctx.beginPath();ctx.moveTo(0,46);ctx.lineTo(512,46);ctx.stroke();
  if(peaks?.length){const w=512/peaks.length;for(let i=0;i<peaks.length;i++){const h=Math.max(1,Math.min(1,peaks[i])*86);ctx.fillStyle=i/peaks.length<progress?(style==='gold'?'#efc27b':'#83b6ff'):'#536981';ctx.fillRect(i*w,46-h/2,Math.max(1,w-1),h);}if(progress>0){ctx.fillStyle='#f0f3f8';ctx.fillRect(Math.min(510,progress*512),0,2,92);}}
  else{ctx.fillStyle='#b3bdcb';ctx.font='14px Segoe UI';ctx.textAlign='center';ctx.fillText('No decoded waveform',256,50);}
  return canvas;
}
function deck(label,d,rate,style){
  const p=el('section',undefined,'panel studio-deck'),seconds=(d?.position??0)/rate,total=(d?.frames??0)/rate;
  p.append(el('div',label+' · '+(d?.state??'empty'),'eyebrow'),el('h2',d?.title??'No audio loaded'),el('p',[d?.artist,d?.kind,d?.playlistId].filter(Boolean).join(' · ')||'Waiting for audio','muted'),wave(d?.waveform,total?Math.min(1,seconds/total):0,style));
  const time=el('div',undefined,'studio-times');time.append(el('strong',clock(seconds)),el('span',total?'−'+clock(Math.max(0,total-seconds))+' remaining':'—','muted'));p.append(time);
  return p;
}
function meter(label,value){
  const row=el('div',undefined,'studio-meter'),bar=el('meter');bar.min=-60;bar.max=0;bar.low=-36;bar.high=-6;bar.optimum=-12;bar.value=Math.max(-60,Math.min(0,value??-60));bar.setAttribute('aria-label',label+' peak dBFS');row.append(el('strong',label),bar,el('span',Number.isFinite(value)&&value>-60?value.toFixed(1)+' dBFS':'−∞ dBFS','muted'));return row;
}
function studioPanel(data,execute){
  const s=data.studio,root=el('div'),decks=el('div',undefined,'studio-decks'),rate=s?.sampleRate??48000;
  const first=s?.outgoing??s?.current,second=s?.outgoing?s.current:s?.next;
  decks.append(deck(s?.outgoing?'OUTGOING':'NOW PLAYING',first,rate,'blue'),deck(s?.outgoing?'INCOMING':'UP NEXT',second,rate,'gold'));root.append(decks);
  const mix=el('section',undefined,'panel'),actions=el('div',undefined,'row-actions');mix.append(el('h2','Master output'),el('p',s?'Engine state: '+s.phase:'Start playout to receive audio measurements.','muted'));
  const live=s?.meter&&Date.now()-s.meter.at<2500?s.meter:null;
  mix.append(meter('L',live?.leftDb),meter('R',live?.rightDb),wave(live?.scope,1));
  if(s?.transition){const p=el('progress');p.max=s.transition.frames;p.value=s.transition.position;p.setAttribute('aria-label','Active crossfade progress');mix.append(el('p','Crossfading · '+(s.transition.frames/rate).toFixed(1)+' seconds'),p);}
  const g=s?.masterGainDb??0,f=s?.musicFade??4;
  const down=button('Master −3 dB',()=>void execute('master-gain',{gainDb:Math.max(-30,g-3)})),up=button('Master +3 dB',()=>void execute('master-gain',{gainDb:Math.min(0,g+3)})),shorter=button('Fade −1 s',()=>void execute('crossfade',{seconds:Math.max(0,f-1)})),longer=button('Fade +1 s',()=>void execute('crossfade',{seconds:Math.min(5,f+1)}));
  down.disabled=!s||g<=-30;up.disabled=!s||g>=0;shorter.disabled=!s||f<=0;longer.disabled=!s||f>=5;
  actions.append(down,up,shorter,longer);mix.append(el('p','Master: '+g+' dB · Automatic music crossfade: '+f+' s','muted'),actions,el('p','Live adjustments are session-only. Save the default crossfade in Audio settings. Levels represent PCM accepted by the local output sink, not listener delivery.','muted'));root.append(mix);
  const queue=el('section',undefined,'panel'),p=data.playlist;
  queue.append(el('h2',p?'Playlist · '+p.id:'Active playlist'),el('p',p?(p.shuffle?'Shuffle rotation':'Configured track order')+' · '+p.total+' songs. This is the configured list, not a guaranteed future sequence. The prepared next item is shown above.':'Start a configured programme to see its songs.','muted'));
  if(p){const list=el('ol',undefined,'studio-queue');for(const a of p.tracks){const row=el('li'),active=a.id===s?.current?.assetId,next=a.id===s?.next?.assetId;row.append(el('span',a.title+(a.artist?' · '+a.artist:'')),el('span',active?'Playing':next?'Up next':clock(a.durationSeconds),active?'good':next?'warn':'muted'));list.append(row);}queue.append(list);if(p.total>p.tracks.length)queue.append(el('p','Showing first '+p.tracks.length+' tracks. Open Playlists for the full configured list.','muted'));}
  root.append(queue);return root;
}
export function renderPresenter(view,data,reload){
  const root=el('div'),section=el('section',undefined,'panel'),current=data.current,mic=data.microphone??{};
  const feedback=el('p',notice,noticeFailed?'bad':'muted');feedback.setAttribute('role','status');root.append(feedback);
  async function execute(action,fields={}){
    if(root.dataset.presenterBusy)return;
    root.dataset.presenterBusy='true';for(const b of root.querySelectorAll('button'))b.disabled=true;
    feedback.textContent='Sending command…';
    try{const r=await command(data,action,fields);notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}
    finally{delete root.dataset.presenterBusy;feedback.textContent=notice;feedback.className=noticeFailed?'bad':'muted';reload();}
  }
  section.append(el('h2','Transport'),el('p',data.connected?'Playout control connected':'Playout control offline',data.connected?'good':'warn'));
  if(!data.connected)section.append(el('p','Start your station using the control below. Configure a playlist first if needed.','muted'));
  else if(current){section.append(el('div',current.title,'hero-title'),el('p',[current.artist,current.kind,current.playlistId].filter(Boolean).join(' · '),'muted'),el('p','Started '+new Date(current.startedAt).toLocaleString()+' · '+Math.round(current.durationSeconds)+' seconds (catalogue)','muted'));}
  else section.append(el('p',data.blocked?'Playback blocked. Repair the mandatory media before continuing.':'Waiting for a playable item.','muted'));
  const skip=button('Skip song',()=>void execute('skip',{playbackId:current.playbackId}));skip.disabled=!data.connected||current?.kind!=='music';
  const start=button('Start station',async()=>{root.dataset.presenterBusy='true';start.disabled=true;try{const r=await write('station-start',{});notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}finally{delete root.dataset.presenterBusy;reload();}});start.disabled=data.connected;
  const stop=button('Stop station',()=>{const ui=dialog('Stop playout','Stop the current local station? Incomplete audio is not counted as completed.',reload);const b=button('Stop',async()=>{ui.busy(true);try{const r=await write('station-stop',{launchId:data.launchId,session:data.session});ui.message(r.message);ui.changed();b.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(b);});stop.disabled=!data.connected;
  const transport=el('div',undefined,'row-actions');transport.append(start,stop,skip);section.append(transport);
  const microphones=el('section',undefined,'panel');microphones.append(el('h2','Microphone'),el('p',mic.available?(mic.muted?'Muted':'Enabled during music only'):'Microphone unavailable',mic.available&&!mic.muted?'good':'muted'),el('p','Gain: '+(mic.gainDb??0)+' dB. Adverts, introductions and jingles remain protected.','muted'));
  const actions=el('div',undefined,'row-actions'),toggle=button(mic.muted?'Enable microphone':'Mute microphone',()=>void execute('mute',{muted:!mic.muted})),minus=button('−1 dB',()=>void execute('gain',{gainDb:Math.max(-24,mic.gainDb-1)})),plus=button('+1 dB',()=>void execute('gain',{gainDb:Math.min(18,mic.gainDb+1)}));toggle.disabled=!data.connected||!mic.available;minus.disabled=!data.connected||!mic.available||mic.gainDb<=-24;plus.disabled=!data.connected||!mic.available||mic.gainDb>=18;actions.append(toggle,minus,plus);microphones.append(actions);
  const jingles=el('section',undefined,'panel'),queue=button('Queue jingle',()=>jinglePicker(data,reload));queue.disabled=!data.connected||data.blocked||data.queued.length>=32;jingles.append(el('h2','Manual jingle queue'),queue,el('p','Queued requests: '+data.queued.length+' / 32','muted'));for(const a of data.queued)jingles.append(el('p',a.title));if(!data.queued.length)jingles.append(el('p','No manual jingles queued.','muted'));
  root.append(section,studioPanel(data,execute),microphones,jingles,el('p','Commands are acknowledged by the current playout process. Acknowledgement does not prove that audio reached listeners.','muted'));view.replaceChildren(root);
}
