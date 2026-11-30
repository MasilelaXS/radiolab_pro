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
  section.append(el('h2','Current playback'),el('p',data.connected?'Playout control connected':'Playout control offline',data.connected?'good':'warn'));
  if(!data.connected)section.append(el('p','Start the local playout command to connect. The management host does not start or stop playout yet.','muted'));
  else if(current){section.append(el('div',current.title,'hero-title'),el('p',[current.artist,current.kind,current.playlistId].filter(Boolean).join(' · '),'muted'),el('p','Started '+new Date(current.startedAt).toLocaleString()+' · '+Math.round(current.durationSeconds)+' seconds (catalogue)','muted'));}
  else section.append(el('p',data.blocked?'Playback blocked. Repair the mandatory media before continuing.':'Waiting for a playable item.','muted'));
  const skip=button('Skip song',()=>void execute('skip',{playbackId:current.playbackId}));skip.disabled=!data.connected||current?.kind!=='music';section.append(skip);
  const microphones=el('section',undefined,'panel');microphones.append(el('h2','Microphone'),el('p',mic.available?(mic.muted?'Muted':'Enabled during music only'):'Microphone unavailable',mic.available&&!mic.muted?'good':'muted'),el('p','Gain: '+(mic.gainDb??0)+' dB. Adverts, introductions and jingles remain protected.','muted'));
  const actions=el('div',undefined,'row-actions'),toggle=button(mic.muted?'Enable microphone':'Mute microphone',()=>void execute('mute',{muted:!mic.muted})),minus=button('−1 dB',()=>void execute('gain',{gainDb:Math.max(-24,mic.gainDb-1)})),plus=button('+1 dB',()=>void execute('gain',{gainDb:Math.min(18,mic.gainDb+1)}));toggle.disabled=!data.connected||!mic.available;minus.disabled=!data.connected||!mic.available||mic.gainDb<=-24;plus.disabled=!data.connected||!mic.available||mic.gainDb>=18;actions.append(toggle,minus,plus);microphones.append(actions);
  const jingles=el('section',undefined,'panel'),queue=button('Queue jingle',()=>jinglePicker(data,reload));queue.disabled=!data.connected||data.blocked||data.queued.length>=32;jingles.append(el('h2','Manual jingle queue'),queue,el('p','Queued requests: '+data.queued.length+' / 32','muted'));for(const a of data.queued)jingles.append(el('p',a.title));if(!data.queued.length)jingles.append(el('p','No manual jingles queued.','muted'));
  root.append(section,microphones,jingles,el('p','Commands are acknowledged by the current playout process. Acknowledgement does not prove that audio reached listeners.','muted'));view.replaceChildren(root);
}
