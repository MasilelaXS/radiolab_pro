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
  const dark=style==='blue'&&!canvas.classList.contains('studio-scope');ctx.fillStyle=dark?'#342052':'#f3f4f8';ctx.fillRect(0,0,512,92);ctx.strokeStyle=dark?'#604881':'#dfe2eb';ctx.beginPath();ctx.moveTo(0,46);ctx.lineTo(512,46);ctx.stroke();
  if(peaks?.length){const w=512/peaks.length;for(let i=0;i<peaks.length;i++){const h=Math.max(1,Math.min(1,peaks[i])*86);ctx.fillStyle=i/peaks.length<progress?(dark?'#a36dff':style==='gold'?'#9d88db':'#5144c5'):(dark?'#a69abf':'#c3c6d8');ctx.fillRect(i*w,46-h/2,Math.max(1,w-1),h);}if(progress>0){ctx.fillStyle=dark?'#fff':'#211c3c';ctx.fillRect(Math.min(510,progress*512),0,2,92);}}
  else{ctx.fillStyle=dark?'#d8cce8':'#777b8f';ctx.font='14px Segoe UI';ctx.textAlign='center';ctx.fillText('No decoded waveform',256,50);}
}
function artwork(variant='',id=null){
  const art=el('div',undefined,'track-art '+variant);art.setAttribute('aria-hidden','true');
  const disc=el('div',undefined,'art-disc');disc.append(icon('music'));art.append(disc);
  if(id){
    const img=el('img');img.alt='';img.decoding='async';img.hidden=true;art.append(img);
    const url='/api/v1/artwork?'+new URLSearchParams({id});
    const show=async(attempt=0)=>{
      if(!art.isConnected)return;
      let objectUrl;
      try{
        const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
        if(response.status===404){art.title='No embedded album artwork';return;}
        if(!response.ok)throw Error('Artwork unavailable');
        const blob=await response.blob();
        if(!art.isConnected)return;
        if(blob.type!=='image/jpeg'||!blob.size)throw Error('Invalid artwork response');
        objectUrl=URL.createObjectURL(blob);
        img.src=objectUrl;await img.decode();
        if(art.isConnected){img.hidden=false;disc.hidden=true;art.title='Embedded album artwork';}
      }catch{
        img.hidden=true;disc.hidden=false;
        if(attempt<2&&art.isConnected)setTimeout(()=>void show(attempt+1),2000*(attempt+1));
        else art.title='Embedded artwork could not be loaded';
      }finally{if(objectUrl)URL.revokeObjectURL(objectUrl);}
    };
    // The deck is assembled off-DOM; start after it has been attached.
    if(variant==='queue-art'&&typeof IntersectionObserver==='function'){
      const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();void show();}},{rootMargin:'0px'});
      queueMicrotask(()=>{if(art.isConnected)observer.observe(art);});
    }else queueMicrotask(()=>void show());
  }return art;
}
function deck(label,d,rate,style,execute=null){
  const p=el('section',undefined,'studio-deck '+(style==='gold'?'deck-next':'deck-primary')),seconds=(d?.position??0)/rate,total=(d?.frames??0)/rate;
  const heading=el('div',undefined,'deck-heading'),details=el('div',undefined,'deck-detail');
  details.append(el('div',label,'eyebrow'),el('h2',d?.title??'No audio loaded'),el('p',[d?.artist,d?.kind].filter(Boolean).join(' · ')||'Waiting for audio','muted'));
  heading.append(artwork(style==='gold'?'next-art':'',d?.kind==='music'?d.assetId:null),details);if(d?.title)details.title=d.title;
  const graph=wave(d?.waveform,total?Math.min(1,seconds/total):0,style);p.append(heading,graph);
  if(style==='blue'&&d?.kind==='music'&&d.playbackId&&total>0){
    const canSeek=!!execute&&d.state==='playing';
    const seek=el('input',undefined,'seek-control');seek.type='range';seek.min='0';seek.max=String(Math.max(0,Math.floor((total-1/rate)*10)/10));seek.step='0.1';seek.value=String(seconds);seek.setAttribute('aria-label','Seek current song');seek.disabled=!canSeek;seek.title=canSeek?'Drag to seek':'Seeking unavailable during transition';
    const target=()=>Math.min(Number(seek.max),Math.max(0,Number(seek.value)));
    seek.addEventListener('pointerdown',()=>{seek.dataset.editing='true';});
    seek.addEventListener('pointercancel',()=>{delete seek.dataset.editing;});
    seek.addEventListener('pointerup',()=>{delete seek.dataset.editing;});
    seek.addEventListener('input',()=>{seek.dataset.editing='true';seek.setAttribute('aria-valuetext',clock(target()));paintWave(graph,d.waveform,target()/total,style);});
    seek.addEventListener('change',()=>{delete seek.dataset.editing;if(canSeek)void execute('seek',{playbackId:d.playbackId,seconds:target()});});
    seek.addEventListener('blur',()=>{delete seek.dataset.editing;});
    if(canSeek){graph.classList.add('seekable');graph.title='Click the waveform to seek';graph.addEventListener('click',event=>{const rect=graph.getBoundingClientRect();const seconds=Math.min(Number(seek.max),Math.max(0,(event.clientX-rect.left)/rect.width*total));void execute('seek',{playbackId:d.playbackId,seconds});});}
    p.append(seek);
  }
  const time=el('div',undefined,'studio-times');time.append(el('strong',clock(seconds)),el('span',total?'−'+clock(Math.max(0,total-seconds))+' remaining':'—','muted'));if(d?.trimmedFrames){time.title='Silence trimmed: '+(d.trimmedFrames/rate).toFixed(1)+' s';}p.append(time);if(style==='gold'&&d?.state==='fading in')p.classList.add('is-incoming');
  return p;
}
function meter(label,value){
  const row=el('div',undefined,'studio-meter'),bar=el('meter');bar.min=-60;bar.max=0;bar.low=-36;bar.high=-6;bar.optimum=-12;bar.value=Math.max(-60,Math.min(0,value??-60));bar.setAttribute('aria-label',label+' peak dBFS');row.append(el('strong',label),bar,el('span',Number.isFinite(value)&&value>-60?value.toFixed(1)+' dBFS':'−∞ dBFS','muted'));return row;
}
function studioPanel(data,execute,transport,extras,previousOpen){
  const s=data.studio,root=el('div',undefined,'studio-v8'),decks=el('div',undefined,'v8-decks'),rate=s?.sampleRate??48000;
  const first=s?.outgoing??s?.current,second=s?.outgoing?s.current:s?.next;
  decks.append(deck(s?.outgoing?'OUTGOING':'NOW PLAYING',first,rate,'blue',s?.outgoing?null:execute),deck(s?.outgoing?'INCOMING':'UP NEXT',second,rate,'gold'));root.append(transport);
  const stage=el('div',undefined,'v8-player');stage.append(decks);
  const mix=el('section',undefined,'studio-output'),head=el('div',undefined,'studio-section-head');head.append(el('h2','OUTPUT · dBFS'),el('span',s?s.phase:'Offline','muted studio-phase'));mix.append(head);
  const live=s?.meter&&Date.now()-s.meter.at<2500?s.meter:null;
  const scope=wave(live?.scope,1,'scope');scope.classList.add('studio-scope');mix.append(meter('L',live?.leftDb),meter('R',live?.rightDb));
  if(s?.transition){const p=el('progress',undefined,'crossfade-progress');p.max=s.transition.frames;p.value=s.transition.position;p.setAttribute('aria-label','Active crossfade progress');const transition=el('div',undefined,'transition-strip');transition.append(el('span','Crossfade · '+(s.transition.frames/rate).toFixed(1)+' s'),p);decks.append(transition);}
  const g=s?.masterGainDb??0,f=s?.musicFade??4;
  const gain=el('input');gain.type='range';gain.min='-30';gain.max='0';gain.step='1';gain.value=g;gain.disabled=!s;gain.setAttribute('aria-label','Master volume in decibels');
  const gainLabel=el('strong',g+' dB');gain.addEventListener('input',()=>{gainLabel.textContent=gain.value+' dB';});gain.addEventListener('change',()=>{void execute('master-gain',{gainDb:Number(gain.value)});});
  const fade=el('select');fade.setAttribute('aria-label','Music crossfade duration');for(let i=0;i<=5;i++){const o=el('option',i===0?'Off':i+' sec');o.value=i;fade.append(o);}fade.value=String(f);fade.disabled=!s;fade.addEventListener('change',()=>{void execute('crossfade',{seconds:Number(fade.value)});});
  const gainRow=el('label',undefined,'mixer-control'),fadeRow=el('label',undefined,'mixer-control');gainRow.append(icon('volume-2'),el('span','Master'),gain,gainLabel);fadeRow.append(icon('shuffle'),el('span','Crossfade'),fade);
  const advanced=el('details',undefined,'studio-advanced');advanced.open=previousOpen;
  const summary=el('summary','Tools');summary.prepend(icon('sliders'));summary.title='Audio and presenter tools';
  const pop=el('div',undefined,'studio-tools-popover'),popHead=el('div',undefined,'studio-section-head'),close=button('Close',()=>{advanced.open=false;summary.focus();});popHead.append(el('h2','Audio & presenter tools'),close);pop.append(popHead,scope,el('small','Live mixer changes apply to this session. Save defaults in Audio settings.','muted'),extras);advanced.append(summary,pop);
  advanced.addEventListener('keydown',e=>{if(e.key==='Escape'&&advanced.open){e.stopPropagation();advanced.open=false;summary.focus();}});
  const controls=el('div',undefined,'studio-mix-controls');controls.append(gainRow,fadeRow);
  const bottom=el('div',undefined,'studio-bottom');bottom.append(controls,advanced);stage.append(bottom);transport.append(mix);
  const queue=el('section',undefined,'studio-playlist'),p=data.playlist,qhead=el('div',undefined,'studio-section-head'),playlistTitle=el('div',undefined,'playlist-heading'),link=el('a','Edit playlist','text-link');link.href='#playlists';
  playlistTitle.append(el('h2',p?.id??'Play queue'),el('span',p?p.total+' songs · '+(data.queueCycle>1||p.shuffle?'Shuffled rotation':'Sequential rotation')+(data.programmeMode?' · '+data.programmeMode:''):'No playlist selected','playlist-count'));
  qhead.append(playlistTitle,link);queue.append(qhead);
  if(data.configurationPending)queue.append(el('div','Legacy configuration · awaiting protected playback boundary','playlist-pending'));
  const subtitle=el('div',undefined,'queue-heading');subtitle.append(el('span','#'),el('span','TITLE / ARTIST'),el('span','TIME'));queue.append(subtitle);
  const rows=data.playQueue??[];
  if(rows.length){const list=el('ol',undefined,'studio-queue');for(const [i,a] of rows.entries()){
    const row=el('li'),number=el('span',String(i+1).padStart(2,'0'),'track-index'),meta=el('span',undefined,'track-meta');
    if(a.role==='playing'||a.role==='outgoing'){row.className='track-playing';number.replaceChildren(icon('activity'));}
    else if(a.role==='next'){row.className='track-next';number.replaceChildren(icon('skip-forward'));}
    else if(a.role==='played')row.className='track-played';
    else if(a.role==='pending'||a.role==='unavailable')row.className='track-pending';
    meta.title=a.title+(a.artist?' — '+a.artist:'');meta.append(el('strong',a.title),el('small',a.removed?'Finishing · removed from saved playlist':a.role==='playing'?'Now playing':a.role==='outgoing'?'Fading out':a.role==='next'?'Next':a.role==='played'?'Earlier in rotation':a.role==='pending'?'New · pending activation':a.role==='unavailable'?'Unavailable':a.role==='waiting'?'Waiting for rotation':a.artist||a.kind));row.append(number,artwork('queue-art',a.kind==='music'?a.id:null),meta,el('span',clock(a.durationSeconds),'track-duration'));list.append(row);
  }queue.append(list);}
  else{const empty=el('div',undefined,'playlist-empty');empty.append(icon('list'),el('p',p?'Waiting for next rotation':'Start the station to see the play queue'));queue.append(empty);}
  queue.append(el('small','Playback proceeds down the list. All songs stay visible.','queue-note'));
  const workspace=el('div',undefined,'v8-columns');workspace.append(stage,queue);root.append(workspace);return root;
}
// The metadata render is separate from the lightweight audio telemetry loop.
const instances=new WeakMap();
const identity=d=>d?[d.assetId,d.playbackId,d.state,d.frames,d.waveform?.length??0]:null;
function structuralKey(d){
  const s=d.studio;
  return JSON.stringify([d.connected,d.session,d.launchId,d.lifecycle,d.current,d.microphone,d.queued,d.blocked,d.playlist,d.playQueue,d.queueCycle,d.queueTruncated,d.configurationPending,d.configurationRevision,d.programmeMode,s&&[identity(s.current),identity(s.outgoing),identity(s.next),!!s.transition,!!s.skipPending,s.masterGainDb,s.musicFade],notice,noticeFailed]);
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
    const canvas=panel.querySelector('canvas'),seek=panel.querySelector('.seek-control'),pixel=Math.floor(progress*512);
    if(seek?.dataset.editing)return;
    if(seek){seek.value=String(Math.min(Number(seek.max),elapsed));seek.setAttribute('aria-valuetext',clock(elapsed));}
    if(canvas.dataset.pixel!==String(pixel)){paintWave(canvas,old.waveform,progress,i?'gold':'blue');canvas.dataset.pixel=String(pixel);}
    panel.querySelector('.studio-times strong').textContent=clock(elapsed);
    panel.querySelector('.studio-times span').textContent=total?'−'+clock(Math.max(0,total-elapsed))+' remaining':'—';
  });
  const phase=root.querySelector('.studio-phase');
  phase.textContent=!connected?'Offline':s?s.phase:'Waiting';
  const sample=connected&&s?.meter&&Date.now()-s.meter.at<1200?s.meter:null;
  root.querySelectorAll('.studio-meter').forEach((row,i)=>{const value=i?sample?.rightDb:sample?.leftDb;row.querySelector('meter').value=Math.max(-60,Math.min(0,value??-60));row.querySelector('span').textContent=Number.isFinite(value)&&value>-60?value.toFixed(1)+' dBFS':'−∞ dBFS';});
  const scope=root.querySelector('.studio-scope');if(scope?.closest('details')?.open)paintWave(scope,sample?.scope,1,'scope');
  const progress=root.querySelector('.crossfade-progress');
  if(progress&&s?.transition){progress.max=s.transition.frames;progress.value=s.transition.position;}
}
function startLiveUpdates(view,instance,reload){
  let stopped=false,metadataInFlight=false,lastMetadata=0,timer;
  const root=instance.root;
  const active=()=>!stopped&&root.isConnected&&instances.get(view)===instance;
  const read=async path=>{const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(1500)});if(r.status===401){location.replace('/login');throw Error('Session expired');}if(!r.ok)throw Error('Studio request failed');return r.json();};
  const metadata=async()=>{
    if(!active()||metadataInFlight||root.dataset.presenterBusy||root.querySelector('.seek-control[data-editing]')||document.querySelector('dialog[open]'))return;
    metadataInFlight=true;lastMetadata=performance.now();
    try{const d=await read('/api/v1/presenter');if(active()&&!root.dataset.presenterBusy&&!root.querySelector('.seek-control[data-editing]')&&!document.querySelector('dialog[open]'))renderPresenter(view,d,reload);}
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
  const previousOpen=!!(previous?.root.isConnected&&previous.root.querySelector('.studio-advanced')?.open);
  const sameTrack=previous?.original?.current?.playbackId===data.studio?.current?.playbackId;
  const oldList=previous?.root.isConnected?previous.root.querySelector('.studio-queue'):null,oldPlaying=oldList?.querySelector('.track-playing');
  const follow=!oldList||!!(oldPlaying&&oldPlaying.getBoundingClientRect().bottom>=oldList.getBoundingClientRect().top&&oldPlaying.getBoundingClientRect().top<=oldList.getBoundingClientRect().bottom);
  const scroll=oldList?.scrollTop??0;
  previous?.stop?.();
  const root=el('div',undefined,'studio-root studio-r8'),section=el('section',undefined,'studio-transport'),current=data.current,mic=data.microphone??{},life=data.lifecycle??{};
  const feedback=el('p',notice,noticeFailed?'bad studio-feedback':'muted studio-feedback');feedback.setAttribute('role','status');root.append(feedback);if(notice&&!noticeFailed)setTimeout(()=>{if(feedback.isConnected&&feedback.textContent===notice&&!noticeFailed)feedback.textContent='';},3500);
  async function execute(action,fields={}){
    if(root.dataset.presenterBusy)return;
    root.dataset.presenterBusy='true';const before=new Map([...root.querySelectorAll('button,input,select')].map(b=>[b,b.disabled]));for(const b of before.keys())b.disabled=true;
    feedback.textContent='Sending command…';
    try{const r=await command(data,action,fields);notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}
    finally{delete root.dataset.presenterBusy;for(const [b,disabled] of before)b.disabled=disabled;feedback.textContent=notice;feedback.className=noticeFailed?'bad studio-feedback':'muted studio-feedback';reload();}
  }
  const phase=life.phase??(data.connected?'running':'stopped'),online=phase==='running'||phase==='external',pending=['starting','connecting','stopping'].includes(phase);
  const title={running:data.blocked?'Playout blocked':'On air locally',external:data.blocked?'Playout blocked':'On air locally',starting:'Starting station',connecting:'Connecting audio',stopping:'Stopping station',stopped:'Ready to go on air',failed:'Playout failed','recovery-required':'Recovery required'}[phase]??'Station status';
  const indicator=el('span',online?(data.blocked?'Blocked':data.studio?.skipPending?'Skip pending · audio continues':'Playing locally'):pending?title:phase==='stopped'?'Stopped':title,online&&!data.blocked?'air-state active':'air-state');
  const status=el('div',undefined,'studio-status');status.append(indicator);
  if(life.configured===false){const link=el('a','Create a playlist','text-link');link.href='#playlists';status.append(link);}
  if(data.blocked||phase==='failed'||phase==='recovery-required'){const link=el('a','Station diagnostics','text-link');link.href='#station';status.append(link);}
  const skip=button('Skip',()=>void execute('skip',{playbackId:current.playbackId}));skip.className='player-skip';skip.dataset.icon='skip-forward';skip.title='Skip current song';skip.disabled=!data.connected||current?.kind!=='music'||data.studio?.phase!=='playing'||!!data.studio?.skipPending;if(data.studio?.skipPending)skip.textContent='Preparing next…';
  async function lifecycleCommand(action,body){
    if(root.dataset.presenterBusy)return;root.dataset.presenterBusy='true';
    const controls=[...root.querySelectorAll('button,input,select')],before=controls.map(b=>b.disabled);controls.forEach(b=>b.disabled=true);feedback.textContent=action==='station-start'?'Starting station…':'Stopping station…';
    try{const r=await write(action,body);notice=r.message;noticeFailed=false;}catch(e){notice=e.message;noticeFailed=true;}finally{delete root.dataset.presenterBusy;controls.forEach((b,i)=>b.disabled=before[i]);feedback.textContent=notice;feedback.className=noticeFailed?'bad studio-feedback':'muted studio-feedback';reload();}
  }
  const startButton=button('Start station',()=>void lifecycleCommand('station-start',{}));startButton.className='station-action start-action';startButton.dataset.icon='play';startButton.disabled=life.canStart===false||data.connected||pending;
  const stopButton=button('Stop station',()=>{const ui=dialog('Stop playout','Stop the current local station? Incomplete audio is not counted as completed.',reload);const b=button('Stop station',async()=>{ui.busy(true);try{const r=await write('station-stop',{launchId:life.launchId??data.launchId,session:life.session??data.session});ui.message(r.message);ui.changed();b.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(b);});stopButton.className='station-action stop-action';stopButton.dataset.icon='square';stopButton.disabled=life.canStop===false||(!data.connected&&!life.managed);
  const transport=el('div',undefined,'transport-actions'),primary=online||life.managed?stopButton:startButton;transport.append(primary,skip);section.append(transport,status);
  const microphones=el('section',undefined,'panel');microphones.append(el('h2','Microphone'),el('p',mic.available?(mic.muted?'Muted':'Enabled during music only'):'Microphone unavailable',mic.available&&!mic.muted?'good':'muted'),el('p','Gain: '+(mic.gainDb??0)+' dB. Adverts, introductions and jingles remain protected.','muted'));
  const actions=el('div',undefined,'row-actions'),toggle=button(mic.muted?'Enable microphone':'Mute microphone',()=>void execute('mute',{muted:!mic.muted})),minus=button('−1 dB',()=>void execute('gain',{gainDb:Math.max(-24,mic.gainDb-1)})),plus=button('+1 dB',()=>void execute('gain',{gainDb:Math.min(18,mic.gainDb+1)}));toggle.disabled=!data.connected||!mic.available;minus.disabled=!data.connected||!mic.available||mic.gainDb<=-24;plus.disabled=!data.connected||!mic.available||mic.gainDb>=18;actions.append(toggle,minus,plus);microphones.append(actions);
  const jingles=el('section',undefined,'panel'),queue=button('Queue jingle',()=>jinglePicker(data,reload));queue.disabled=!data.connected||data.blocked||data.queued.length>=32;jingles.append(el('h2','Manual jingle queue'),queue,el('p','Queued requests: '+data.queued.length+' / 32','muted'));for(const a of data.queued)jingles.append(el('p',a.title));if(!data.queued.length)jingles.append(el('p','No manual jingles queued.','muted'));
  const extras=el('div',undefined,'studio-extras');extras.append(microphones,jingles);
  // Keep frequent presenter actions one click away, without separate always-visible panels.
  const quick=el('div',undefined,'studio-quick');
  toggle.className='quick-action';toggle.textContent='';toggle.classList.toggle('mic-active',mic.available&&!mic.muted);toggle.dataset.icon=mic.muted?'mic-off':'mic';toggle.setAttribute('aria-label',mic.muted?'Enable microphone':'Mute microphone');toggle.title=mic.available?(mic.muted?'Enable microphone':'Mute microphone'):'Microphone unavailable';
  queue.className='quick-action';queue.textContent=data.queued.length?String(data.queued.length):'';queue.title='Queue a jingle';queue.dataset.icon='headphones';queue.setAttribute('aria-label','Queue a jingle');quick.append(toggle,queue);
  section.append(quick);

  root.append(studioPanel(data,execute,section,extras,previousOpen));
  const note=el('p','Local playout · TikTok not connected','studio-local-note muted');root.append(note);
  view.replaceChildren(root);const list=root.querySelector('.studio-queue');if(list){list.scrollTop=scroll;if(follow&&(!sameTrack||!oldList)){const playing=list.querySelector('.track-playing');if(playing)list.scrollTop=Math.max(0,playing.offsetTop-list.clientHeight*.35);}}
  const instance={root,signature,session:data.session,connected:data.connected,original:data.studio,apply:(s,connected)=>updateTelemetry(root,data.studio,s,connected)};
  instances.set(view,instance);startLiveUpdates(view,instance,reload);
}
