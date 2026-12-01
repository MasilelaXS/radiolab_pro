import { dialog, write, importButton } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,control){const l=el('label',label,'field');l.append(control);return l;}
function checkbox(label,checked){const input=el('input');input.type='checkbox';input.checked=checked;const l=el('label',undefined,'check-field');l.append(input,document.createTextNode(label));return {input,label:l};}
const duration=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
async function read(path){const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(5000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load playlists.');return d;}
// Browse only eligible library items; scan raw catalogue pages until the visible
// page is full, so exclusions never produce misleading empty intermediate pages.
export async function browseAvailable(readPage,{search='',excluded=new Set(),kind='music',offset=0,limit=30,signal}={}){
  let rawOffset=0,skipped=0,items=[],hasMore=true;
  const seen=new Set();
  while(hasMore&&items.length<=limit){
    signal?.throwIfAborted();
    const data=await readPage({kind,search,offset:rawOffset,limit:100},signal);
    signal?.throwIfAborted();
    if(!Array.isArray(data.items))throw Error('Invalid media catalogue response.');
    for(const a of data.items){
      if(a.quarantined||a.archived||a.unavailable||excluded.has(a.id)||seen.has(a.id))continue;
      seen.add(a.id);
      if(skipped<offset){skipped++;continue;}
      items.push(a);
      if(items.length>limit)break;
    }
    rawOffset+=data.items.length;
    hasMore=!!data.hasMore&&data.items.length>0;
  }
  return {items:items.slice(0,limit),hasMore:items.length>limit};
}
export function appendUnique(existing,additions,max=5000){
  const byId=new Set(existing.map(a=>a.id)),result=[...existing];
  for(const a of additions)if(!byId.has(a.id)&&result.length<max&&!a.quarantined&&!a.archived&&!a.unavailable){result.push(a);byId.add(a.id);}
  return result;
}
function mediaBrowser({title,kind,existing,single=false,max=5000,onAdd}){
  const ui=dialog(title,'Search your media library and select '+(single?'one item.':'one or more items. Already added media is hidden.'),()=>{});
  ui.content.className='playlist-browser';
  const excluded=new Set(existing.map(a=>a.id)),chosen=new Map(),capacity=single?1:Math.max(0,max-existing.length),pageSize=30;
  let offset=0,serial=0,abort,closed=false,loading=false,items=[],hasMore=false,timer;
  const modal=ui.content.closest('dialog');modal.classList.add('playlist-media-modal');
  let returnFocus=null;
  modal.addEventListener('close',()=>{closed=true;clearTimeout(timer);abort?.abort();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
  ui.actions.firstElementChild.textContent='Cancel';
  const search=el('input');search.type='search';search.placeholder='Search by title or artist';search.maxLength=200;search.setAttribute('aria-label','Search media library');
  const status=el('p',undefined,'muted browser-status');status.setAttribute('role','status');
  const count=el('span',undefined,'browser-count');
  const master=el('input');master.type='checkbox';master.setAttribute('aria-label','Select all on this page');
  const masterLabel=el('label',undefined,'browser-select-all');masterLabel.append(master,document.createTextNode('Select page'));
  const results=el('div',undefined,'browser-results'),nav=el('div',undefined,'browser-nav'),pageLabel=el('span',undefined,'muted');
  const prev=button('Previous',()=>{offset=Math.max(0,offset-pageSize);void load();}),next=button('Next',()=>{offset+=pageSize;void load();});
  const clear=button('Clear selection',()=>{chosen.clear();render();});
  const add=button(single?'Select media':'Add selected',()=>{if(!chosen.size||closed)return;returnFocus=onAdd([...chosen.values()]);modal.close();});
  ui.actions.prepend(add);
  function select(a,value){
    if(value){if(excluded.has(a.id)||a.quarantined||a.archived||a.unavailable)return;if(single)chosen.clear();if(chosen.size<capacity)chosen.set(a.id,a);}
    else chosen.delete(a.id);
  }
  function render(){
    if(closed)return;
    const scroll=results.scrollTop,focused=results.contains(document.activeElement)?document.activeElement.dataset.mediaId:null;
    count.textContent=chosen.size+' selected'+(capacity===0?' · Playlist limit reached':'');
    add.textContent=single?'Select media':'Add '+chosen.size+' selected';
    add.disabled=!chosen.size||loading;clear.disabled=!chosen.size;
    master.checked=items.length>0&&items.every(a=>chosen.has(a.id));
    master.indeterminate=!master.checked&&items.some(a=>chosen.has(a.id));
    master.disabled=loading||!items.length||capacity===0||(!master.checked&&!master.indeterminate&&chosen.size>=capacity);
    prev.disabled=loading||offset===0;next.disabled=loading||!hasMore;
    pageLabel.textContent=items.length?'Showing '+(offset+1)+'–'+(offset+items.length):'';
    results.replaceChildren();
    if(!items.length&&!loading){results.append(el('p',search.value?'No available matching media.':'No available media. All matching items may already be added.', 'browser-empty'));return;}
    for(const a of items){
      const row=el('label',undefined,'browser-media-row'),check=el('input'),meta=el('span',undefined,'browser-media-meta');
      check.type=single?'radio':'checkbox';if(single)check.name='playlist-single-media';
      check.dataset.mediaId=a.id;check.checked=chosen.has(a.id);check.disabled=loading||(!single&&!check.checked&&chosen.size>=capacity);
      check.setAttribute('aria-label','Select '+a.title+(a.artist?' by '+a.artist:''));
      meta.append(el('strong',a.title),el('small',a.artist||'Unknown artist','muted'));
      row.append(check,meta,el('span',duration(a.durationSeconds),'muted browser-duration'));
      row.classList.toggle('selected',check.checked);
      check.addEventListener('change',()=>{select(a,check.checked);render();});results.append(row);
      if(focused===a.id&&!check.disabled)check.focus({preventScroll:true});
    }
    results.scrollTop=scroll;
  }
  async function load(){
    if(closed)return;
    results.scrollTop=0;
    const seq=++serial;abort?.abort();abort=new AbortController();loading=true;items=[];hasMore=false;status.textContent='Loading media…';render();
    try{
      const d=await browseAvailable(async(params,signal)=>{
        const r=await fetch('/api/v1/library?'+new URLSearchParams(params),{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
        if(r.status===401){location.replace('/login');throw Error('Session expired.');}
        if(!r.ok)throw Error('Unable to load media (HTTP '+r.status+').');return r.json();
      },{kind,search:search.value,excluded,offset,limit:pageSize,signal:abort.signal});
      if(seq!==serial||closed)return;
      items=d.items;hasMore=d.hasMore;status.textContent=items.length?'':'No available results.';
    }catch(e){if(seq===serial&&!closed)status.textContent=e.message;}
    finally{if(seq===serial&&!closed){loading=false;render();}}
  }
  master.addEventListener('change',()=>{for(const a of items)select(a,master.checked);render();});
  search.addEventListener('input',()=>{clearTimeout(timer);offset=0;++serial;abort?.abort();loading=true;items=[];hasMore=false;status.textContent='Searching…';render();timer=setTimeout(load,200);});
  search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);offset=0;void load();}});
  const imports=importButton(()=>{offset=0;search.value='';void load();},{kind,single,label:'Import audio',onImported:assets=>{for(const a of assets)if(!excluded.has(a.id))select(a,true);render();}});
  const toolbar=el('div',undefined,'browser-toolbar');toolbar.append(search,imports);
  const controls=el('div',undefined,'browser-controls');if(!single)controls.append(masterLabel);controls.append(count,clear);
  nav.append(prev,pageLabel,next);
  ui.content.append(toolbar,controls,status,results,nav);
  render();search.focus();void load();
}

function editor(view,data,onRefresh){
  const p=data.playlist,creating=!p;
  // The editor lives in the workspace. Only the media browser is modal.
  const root=el('section',undefined,'panel playlist-editor playlist-workspace');
  root.dataset.playlistEditing='true';root.dataset.dirty='false';root.dataset.saving='false';
  const content=el('div',undefined,'playlist-form'),header=el('div',undefined,'playlist-workspace-header'),footer=el('div',undefined,'playlist-workspace-footer'),status=el('p',undefined,'muted'),actions=el('div',undefined,'row-actions');
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const heading=el('div');heading.append(el('h2',creating?'New playlist':p.id),el('p','Manage songs and playback settings.','muted'));
  const leave=()=>{if(root.dataset.saving==='true')return;if(root.dataset.dirty==='true'&&!window.confirm('Discard unsaved playlist changes?'))return;root.removeAttribute('data-playlist-editing');onRefresh();};
  const back=button('Back to playlists',leave);header.append(heading,back);
  const cancel=button('Cancel',leave);actions.append(cancel);footer.append(status,actions);
  root.append(header,content,footer);view.replaceChildren(root);
  const dirty=()=>{root.dataset.dirty='true';};
  content.addEventListener('input',dirty);content.addEventListener('change',dirty);
  let disabledBefore=new Map();
  const ui={content,actions,message(text,failed=false){status.textContent=text;status.className=failed?'bad':'muted';},busy(value){root.dataset.saving=String(value);if(value){disabledBefore=new Map([...root.querySelectorAll('input,button,select')].map(c=>[c,c.disabled]));for(const c of disabledBefore.keys())c.disabled=true;}else{for(const [c,disabled] of disabledBefore)c.disabled=disabled;disabledBefore.clear();}},changed(){root.dataset.dirty='false';}};

  const name=el('input');name.value=p?.id??'';name.maxLength=128;name.readOnly=!creating;
  const shuffle=checkbox('Shuffle from the first rotation',p?.shuffle??false),fallback=checkbox('Use as fallback when no programme is scheduled',p?data.fallbackId===p.id:!data.fallbackId);
  const general=el('input'),specialEvery=el('input');for(const n of [general,specialEvery]){n.type='number';n.min='0';n.max='10000';n.step='1';}
  general.value=String(p?.generalEvery??0);specialEvery.value=String(p?.specialEvery??0);general.readOnly=!data.generalJingleCount;
  let tracks=[...(p?.tracks??[])],intro=p?.intro??null,special=[...(p?.special??[])];
  const selected=el('div',undefined,'playlist-contents');
  function browseTracks(){mediaBrowser({title:'Add songs',kind:'music',existing:tracks,onAdd:assets=>{tracks=appendUnique(tracks,assets);dirty();refreshSelection();return selected.querySelector('[data-add-songs]');}});}
  function browseIntro(){mediaBrowser({title:'Select introduction',kind:'jingle',existing:intro?[intro]:[],single:true,onAdd:assets=>{if(assets.length)intro=assets[0];dirty();refreshSelection();return selected.querySelector('[data-add-intro]');}});}
  function browseSpecial(){mediaBrowser({title:'Add special jingles',kind:'jingle',existing:special,max:500,onAdd:assets=>{special=appendUnique(special,assets,500);dirty();refreshSelection();return selected.querySelector('[data-add-special]');}});}
  function refreshSelection(){
    const list=el('ol',undefined,'playlist-editor-list');
    tracks.forEach((a,i)=>{
      const li=el('li'),meta=el('div',undefined,'playlist-track-meta'),actions=el('div',undefined,'playlist-track-actions');
      meta.append(el('strong',a.title),el('small',(a.artist||'Unknown artist')+' · '+duration(a.durationSeconds)+(a.unavailable?' · Unavailable':''),'muted'));
      const up=button('↑',()=>{[tracks[i-1],tracks[i]]=[tracks[i],tracks[i-1]];dirty();refreshSelection();}),down=button('↓',()=>{[tracks[i],tracks[i+1]]=[tracks[i+1],tracks[i]];dirty();refreshSelection();});
      up.disabled=i===0;down.disabled=i===tracks.length-1;up.setAttribute('aria-label','Move '+a.title+' up');down.setAttribute('aria-label','Move '+a.title+' down');
      const remove=button('Remove',()=>{tracks.splice(i,1);dirty();refreshSelection();});remove.setAttribute('aria-label','Remove '+a.title);
      actions.append(up,down,remove);li.append(el('span',i+1,'playlist-track-number'),meta,actions);list.append(li);
    });
    const section=el('section',undefined,'playlist-edit-section'),head=el('div',undefined,'playlist-edit-heading'),info=el('div');
    info.append(el('h3','Songs'),el('p',tracks.length+' tracks · '+duration(tracks.reduce((sum,a)=>sum+a.durationSeconds,0)),'muted'));
    const add=button('+ Add songs',browseTracks);add.className='playlist-add';add.dataset.addSongs='true';add.disabled=tracks.length>=5000;
    head.append(info,add);section.append(head,tracks.length?list:el('p','No songs yet. Add songs from your media library.','browser-empty'));
    const jingles=el('section',undefined,'playlist-edit-section'),introRow=el('div',undefined,'playlist-edit-heading'),introInfo=el('div');
    introInfo.append(el('h3','Introduction jingle'),el('p',intro?intro.title+(intro.unavailable?' · Unavailable':''):'No introduction selected','muted'));
    const introActions=el('div',undefined,'row-actions');const selectIntro=button(intro?'Change':'Select',browseIntro);selectIntro.dataset.addIntro='true';introActions.append(selectIntro);if(intro)introActions.append(button('Remove',()=>{intro=null;dirty();refreshSelection();}));
    introRow.append(introInfo,introActions);jingles.append(introRow);
    const specialHead=el('div',undefined,'playlist-edit-heading');const addSpecial=button('+ Add jingles',browseSpecial);addSpecial.dataset.addSpecial='true';addSpecial.disabled=special.length>=500;specialHead.append(el('h3','Special jingles · '+special.length),addSpecial);jingles.append(specialHead);
    const specialList=el('ul',undefined,'playlist-editor-list');special.forEach((a,i)=>{const li=el('li');li.append(el('div',a.title+(a.unavailable?' · Unavailable':''),'playlist-track-meta'),button('Remove',()=>{special.splice(i,1);dirty();refreshSelection();}));specialList.append(li);});
    if(special.length)jingles.append(specialList);else jingles.append(el('p','No special jingles selected.','muted'));
    selected.replaceChildren(section,jingles);
  }
  const settings=el('details',undefined,'playlist-settings');settings.append(el('summary','Playlist settings'),field('Playlist name',name),shuffle.label,fallback.label,field('General jingle every N completed songs (0 = off)',general),el('p',data.generalJingleCount?data.generalJingleCount+' general station jingles configured.':'General station jingles are not configured yet.','muted'),field('Special jingle every N completed songs (0 = off)',specialEvery));
  settings.open=creating;ui.content.append(settings,selected);refreshSelection();
  const save=button('Save playlist',async()=>{
    if(!name.value.trim()){settings.open=true;ui.message('Enter a playlist name.',true);name.focus();return;}if(!tracks.length){ui.message('Import or select at least one song.',true);return;}if(!intro){ui.message('Import or select an introduction jingle.',true);return;}
    const generalEvery=general.value===''?NaN:Number(general.value),specialCadence=specialEvery.value===''?NaN:Number(specialEvery.value);
    if(![generalEvery,specialCadence].every(n=>Number.isInteger(n)&&n>=0&&n<=10000)){ui.message('Enter a valid jingle frequency.',true);return;}
    ui.busy(true);
    try{const r=await write('playlist-save',{revision:data.revision,editToken:data.editToken,create:creating,fallback:fallback.input.checked,playlist:{id:name.value.trim(),tracks:tracks.map(a=>a.id),shuffle:shuffle.input.checked,introJingleId:intro.id,jingles:{generalEvery,specialEvery:specialCadence,specialIds:special.map(a=>a.id)}}});ui.changed();if(r.pending){ui.message('Legacy configuration is waiting for a protected playback boundary.');}root.removeAttribute('data-playlist-editing');onRefresh();}
    catch(e){ui.message(e.message,true);}finally{ui.busy(false);}
  });save.className='playlist-add';ui.actions.append(save);if(creating)name.focus();
}
export function renderPlaylists(view,data,onRefresh){
  const section=el('div',undefined,'panel'),head=el('div',undefined,'filters');head.append(el('h2','Playlists'));
  const create=button('New playlist',()=>editor(view,data,onRefresh));create.disabled=false;head.append(create);section.append(head);
  if(data.pending){const note=el('div',undefined,'panel');note.append(el('p','A legacy configuration is waiting for the active programme to finish. Normal playlist edits save immediately.','warn'),button('Cancel pending change',()=>{
    const ui=dialog('Cancel pending configuration','Discard the entire pending station configuration change, not just playlist changes.',onRefresh);const cancel=button('Discard pending change',async()=>{ui.busy(true);try{await write('playlist-cancel',{revision:data.pendingRevision,editToken:data.editToken});ui.changed();ui.message('Pending change cancelled.');cancel.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(cancel);
  }));section.append(note);}
  if(!data.playlists.length)section.append(el('p','No playlists yet. Select New playlist to import songs and an introduction directly.','muted'));
  for(const p of data.playlists){const row=el('div',undefined,'playlist-summary'),info=el('div');info.append(el('strong',p.id),el('p',p.trackCount+' tracks · '+(p.shuffle?'Shuffle':'Sequential first rotation')+(p.scheduled?' · Scheduled':'')+(data.fallbackId===p.id?' · Fallback':''),'muted'));
    const edit=button('Edit',async()=>{edit.disabled=true;try{const d=await read('/api/v1/playlists?'+new URLSearchParams({id:p.id}));if(section.isConnected)editor(view,d,onRefresh);}catch(e){const ui=dialog('Unable to open playlist',e.message,onRefresh);void ui;}finally{edit.disabled=false;}});edit.disabled=false;
    const remove=button('Delete',()=>{const ui=dialog('Delete playlist',p.id+' — remove this playlist only. Audio and history are retained.',onRefresh);const confirm=button('Delete playlist',async()=>{ui.busy(true);try{await write('playlist-delete',{id:p.id,revision:data.revision,editToken:data.editToken});ui.changed();ui.message('Playlist deletion saved.');confirm.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(confirm);});remove.disabled=p.scheduled||data.fallbackId===p.id;row.append(info,edit,remove);section.append(row);}
  view.replaceChildren(section);
}
