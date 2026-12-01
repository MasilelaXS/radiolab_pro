import { installIcons } from './icons.mjs';
import { renderLifecycle } from './lifecycle.mjs';
import { renderAudioSettings } from './audio-settings.mjs';
import { renderPresenter } from './presenter.mjs';
import { renderCampaigns } from './campaigns.mjs';
import { renderJingles } from './jingles.mjs';
import { renderSchedule } from './schedule.mjs';
import { renderPlaylists } from './playlists.mjs';
import { importButton, rowActions } from './media.mjs';
const $=id=>document.getElementById(id);
const view=$('view'),error=$('error'),refresh=$('refresh');
const pages={overview:['Overview','Monitor your local radio station.','/api/v1/workspace'],library:['Media library','Import and manage music, station jingles and advertisements.','/api/v1/library'],playlists:['Playlists','Create and manage playlists and their jingle policies.','/api/v1/playlists'],schedule:['Programme schedule','Manage weekly programming and special-date overrides.','/api/v1/schedule'],jingles:['Jingles','Manage station jingles and playlist-specific insertion policies.','/api/v1/jingles'],campaigns:['Advertisements','Manage commercial campaigns, broadcasting windows and daily performance.','/api/v1/campaigns'],presenter:['Studio','','/api/v1/presenter'],audio:['Audio settings','Configure devices, mixer defaults and recovery.','/api/v1/audio-settings'],station:['Station controls','Start, monitor and stop local playout.','/api/v1/lifecycle'],programming:['Programming','Review configured playlists, schedules and daily campaigns.','/api/v1/programming'],history:['Playback history','Review actual local playback outcomes.','/api/v1/history']};
let active='overview',serial=0,request,offset=0,kind='all',search='',archived=false,searchTimer,timezone='Africa/Johannesburg';
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);if(cls)el.className=cls;return el;};
function block(cls,...children){const el=node('div',undefined,cls);el.append(...children);return el;}
const muted=t=>node('p',t,'muted');
const panel=(name,...children)=>block('panel',node('h2',name),...children);
const duration=s=>Number.isFinite(s)?`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`:'—';
const time=s=>s?new Date(s).toLocaleString('en-ZA',{timeZone:timezone,hour12:false}):'—';
function table(headers,rows,empty){if(!rows.length)return node('p',empty,'empty');const t=node('table'),head=node('thead'),tr=node('tr');for(const h of headers){const th=node('th',h);th.scope='col';tr.append(th);}head.append(tr);t.append(head);const body=node('tbody');for(const row of rows){const tr=node('tr');for(const value of row){const td=node('td');td.append(value instanceof Node?value:document.createTextNode(String(value??'—')));tr.append(td);}body.append(tr);}t.append(body);return block('table-wrap',t);}
function track(row){return block('',node('strong',row.title),node('small',row.artist||row.kind));}
function history(rows){return table(['Media','Programme','Started','Outcome'],rows.map(r=>[track(r),r.playlistId,time(r.startedAt),node('span',r.outcome??'Open record',r.outcome==='completed'?'good':r.outcome==='failed'||r.outcome==='interrupted'?'bad':'muted')]),'No playback records yet.');}
function campaigns(rows,date){return table(['Advertisement','Completed','Target','Remaining'],rows.map(r=>[r.title,r.completed,r.target,r.remaining]),'No eligible campaigns for '+date+'.');}
function metric(label,value){return block('panel',node('span',label,'muted'),node('strong',value,'metric'));}
function dashboard(d){timezone=d.timezone;const c=d.current;const state=d.playbackOutstanding?'Open playback record':d.plannerOwned?'Controller owned':'No active record';const now=block('panel hero',block('',node('p','CURRENT PLAYBACK','eyebrow'),node('div',c?.title??'No active playback record','hero-title'),muted(c?`${c.artist||c.kind} · ${c.playlistId} · ${duration(c.durationSeconds)}`:d.configured?'Start playout using the local operator command.':'Import audio and configure a station to begin.'),muted(c?'Started '+time(c.startedAt):'No audio delivery is inferred from controller ownership.')),node('span',state,'tag'));
  view.replaceChildren(now,block('stats',metric('Playlists',d.playlistCount),metric('Schedule slots',d.slotCount),metric('Quarantined media',d.quarantineCount)),block('cols',panel('Recent playback',history(d.recent)),panel('Station status',node('p',d.configured?`Configuration revision ${d.revision}`:'Not configured'),node('p',d.pendingConfiguration?'Pending configuration changes':'No pending changes',d.pendingConfiguration?'warn':'muted'),node('p','Storage: '+d.storage,'good'),muted('Timezone: '+d.timezone),d.fault?node('p',d.fault,'bad'):muted('No recorded planner fault'))),panel('Today’s advertising · '+d.date,campaigns(d.campaigns,d.date)));
}
function pagination(d){const prev=node('button','Previous'),next=node('button','Next');prev.disabled=d.offset===0;next.disabled=!d.hasMore;prev.addEventListener('click',()=>{offset=Math.max(0,offset-50);void load();});next.addEventListener('click',()=>{offset+=50;void load();});return block('pagination',prev,node('span',d.items.length?`${d.offset+1}–${d.offset+d.items.length}`:'No results','muted'),next);}
function library(d){const filters=block('filters'),input=node('input'),select=node('select'),include=node('input');input.type='search';input.value=search;input.placeholder='Search title or artist';input.setAttribute('aria-label','Search title or artist');select.setAttribute('aria-label','Media type');for(const [value,label] of [['all','All media'],['music','Music'],['jingle','Jingles'],['advert','Adverts']]){const opt=node('option',label);opt.value=value;select.append(opt);}select.value=kind;include.type='checkbox';include.checked=archived;const label=node('label');label.append(include,document.createTextNode('Include archived'));filters.append(input,select,label);
  input.addEventListener('input',()=>{search=input.value;offset=0;clearTimeout(searchTimer);searchTimer=setTimeout(()=>void load(),300);});select.addEventListener('change',()=>{kind=select.value;offset=0;void load();});include.addEventListener('change',()=>{archived=include.checked;offset=0;void load();});
  const existing=document.activeElement===view.querySelector('input[type=search]');const selection=existing?document.activeElement.selectionStart:null;
  const reload=()=>{if(active==='library'){offset=0;void load();}};filters.append(importButton(reload));
  view.replaceChildren(panel('Catalogue',filters,table(['Title / artist','Type','Duration','Status','Actions'],d.items.map(a=>[track(a),a.kind,duration(a.durationSeconds),node('span',a.archived?'Archived':a.quarantined?'Quarantined':'Available',a.quarantined?'warn':'muted'),rowActions(a,reload)]),'No matching media. Select Import audio to add authorised files.'),pagination(d)));if(existing){input.focus();if(selection!==null)input.setSelectionRange(selection,selection);}
}
function programming(d){const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];view.replaceChildren(panel('Playlists',table(['Playlist','Tracks','Rotation','Introduction'],d.playlists.map(p=>[p.id,p.tracks,p.shuffle?'Shuffle':'Sequential',p.intro]),'No playlists configured.')),panel('Schedule',table(['Programme','Days / date','Start','End'],d.slots.map(s=>[s.playlistId,s.kind==='date'?s.date:s.days.map(i=>days[i]).join(', '),s.start,s.end]),'No programme slots configured.')),panel('Daily advertising · '+d.date,campaigns(d.campaigns,d.date)),muted('Fallback playlist: '+(d.fallbackId??'Not configured')));if(d.pending)view.prepend(muted('Latest saved playlists and schedule · awaiting the next safe playback boundary. Advertising counts reflect active programming.'));}
let configurationStamp=null,checkingRevision=false;
const configurationPages=new Set(['playlists','schedule','jingles','campaigns','programming']);
async function load(){const id=++serial;request?.abort();request=new AbortController();view.setAttribute('aria-busy','true');refresh.disabled=true;error.hidden=true;const page=active;const params=new URLSearchParams({limit:'50',offset:String(offset)});if(page==='library'){params.set('kind',kind);params.set('search',search);params.set('archived',archived?'1':'0');}try{const response=await fetch(pages[page][2]+'?'+params,{cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)])});if(response.status===401){location.replace('/login');return;}if(!response.ok)throw Error('Local station request failed ('+response.status+').');const data=await response.json();if(id!==serial)return;if(configurationPages.has(page))configurationStamp=String(data.revision??0)+':'+(data.editToken??'');if(page==='overview')dashboard(data);else if(page==='library')library(data);else if(page==='playlists')renderPlaylists(view,data,()=>{if(active==='playlists')void load();});else if(page==='schedule')renderSchedule(view,data,()=>{if(active==='schedule')void load();});else if(page==='jingles')renderJingles(view,data,()=>{if(active==='jingles')void load();});else if(page==='campaigns')renderCampaigns(view,data,()=>{if(active==='campaigns')void load();});else if(page==='presenter')renderPresenter(view,data,()=>{if(active==='presenter')void load();});else if(page==='audio')renderAudioSettings(view,data,()=>{if(active==='audio')void load();});else if(page==='station')renderLifecycle(view,data,()=>{if(active==='station')void load();});else if(page==='programming')programming(data);else {timezone=data.timezone;view.replaceChildren(panel('Playback records',history(data.items),pagination(data)));}$('connection').textContent='Local service connected';$('connection').className='good';}catch(e){if(id!==serial)return;error.textContent=e.message;error.hidden=false;$('connection').textContent='Service unavailable';$('connection').className='bad';view.replaceChildren(muted('Unable to retrieve current station data. Refresh to try again.'));}finally{if(id===serial){view.setAttribute('aria-busy','false');refresh.disabled=false;}}}
function navigate(){clearTimeout(searchTimer);active=Object.hasOwn(pages,location.hash.slice(1))?location.hash.slice(1):'presenter';offset=0;for(const a of document.querySelectorAll('[data-page]')){if(a.dataset.page===active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}document.body.dataset.page=active;const more=document.querySelector('.nav-more');if(more?.querySelector('[aria-current=page]'))more.open=true;$('page-title').textContent=pages[active][0];$('page-description').textContent=pages[active][1];$('page-description').hidden=!pages[active][1];view.replaceChildren(muted('Loading station data…'));void load();}
refresh.addEventListener('click',()=>void load());window.addEventListener('hashchange',navigate);installIcons();navigate();setInterval(()=>{if((active==='overview'||active==='station')&&!refresh.disabled&&!document.hidden&&!document.querySelector('dialog[open]')&&!view.querySelector('[data-presenter-busy],[data-lifecycle-busy]'))void load();},5000);

async function configureSession(){
  try{
    const response=await fetch('/api/v1/auth/session',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)return;
    const session=await response.json();
    if(!session.enabled)return;
    if(!session.authenticated){location.replace('/login');return;}
    document.querySelector('.sidebar-foot').replaceChildren(node('span','Authenticated workspace'),node('small','HTTPS remote access enabled'));
    const logout=node('button','Sign out');logout.type='button';logout.addEventListener('click',async()=>{
      logout.disabled=true;
      try{const r=await fetch('/api/v1/auth/logout',{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('Sign out failed.');location.replace('/login');}catch(e){error.textContent=e.message;error.hidden=false;logout.disabled=false;}
    });document.querySelector('.sidebar-foot').append(logout);
  }catch{}
}
void configureSession();
setInterval(async()=>{
  if(checkingRevision||!configurationPages.has(active)||refresh.disabled||document.hidden||document.querySelector('dialog[open]'))return;
  checkingRevision=true;const page=active;
  try{const r=await fetch('/api/v1/configuration-revision',{cache:'no-store',signal:AbortSignal.timeout(1500)});if(!r.ok)return;const {stamp}=await r.json();
    if(page===active&&!refresh.disabled&&!document.querySelector('dialog[open]')&&configurationStamp!==stamp)void load();
  }catch{}finally{checkingRevision=false;}
},2000);
