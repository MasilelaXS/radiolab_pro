import { dialog, write, importButton } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,control){const l=el('label',label,'field');l.append(control);return l;}
function checkbox(label,checked){const input=el('input');input.type='checkbox';input.checked=checked;const l=el('label',undefined,'check-field');l.append(input,document.createTextNode(label));return {input,label:l};}
const duration=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
async function read(path){const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(5000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load playlists.');return d;}
function editor(data,onRefresh){
  const p=data.playlist,creating=!p;
  const ui=dialog(creating?'Create playlist':'Edit playlist','Changes are saved to the station configuration and activated at a safe playback boundary if needed.',onRefresh);
  ui.content.className='playlist-editor';
  const name=el('input');name.value=p?.id??'';name.maxLength=128;name.readOnly=!creating;
  const shuffle=checkbox('Shuffle from the first rotation',p?.shuffle??false),fallback=checkbox('Use as fallback when no programme is scheduled',p?data.fallbackId===p.id:!data.fallbackId);
  const general=el('input'),specialEvery=el('input');for(const n of [general,specialEvery]){n.type='number';n.min='0';n.max='10000';n.step='1';}
  general.value=String(p?.generalEvery??0);specialEvery.value=String(p?.specialEvery??0);general.readOnly=!data.generalJingleCount;
  let tracks=[...(p?.tracks??[])],intro=p?.intro??null,special=[...(p?.special??[])];
  const selected=el('div'),results=el('div'),search=el('input'),mode=el('select'),pickerStatus=el('p',undefined,'muted');pickerStatus.setAttribute('role','status');
  search.type='search';search.placeholder='Search title or artist';search.setAttribute('aria-label','Find audio');search.maxLength=200;
  for(const [v,label] of [['tracks','Music tracks'],['intro','Introduction jingle'],['special','Special jingles']]){const o=el('option',label);o.value=v;mode.append(o);}
  mode.setAttribute('aria-label','Select media for');
  let offset=0,serial=0,busy=false;
  function refreshSelection(){
    const list=el('ol',undefined,'playlist-tracks');
    tracks.forEach((a,i)=>{const li=el('li'),label=el('span',a.title+(a.artist?' · '+a.artist:'')+' · '+duration(a.durationSeconds)+(a.unavailable?' · Unavailable':''));const up=button('Up',()=>{[tracks[i-1],tracks[i]]=[tracks[i],tracks[i-1]];refreshSelection();}),down=button('Down',()=>{[tracks[i],tracks[i+1]]=[tracks[i+1],tracks[i]];refreshSelection();});up.disabled=i===0;down.disabled=i===tracks.length-1;up.setAttribute('aria-label','Move '+a.title+' up');down.setAttribute('aria-label','Move '+a.title+' down');li.append(label,up,down,button('Remove',()=>{tracks.splice(i,1);refreshSelection();}));list.append(li);});
    const specialList=el('ul',undefined,'playlist-tracks');special.forEach((a,i)=>{const li=el('li');li.append(el('span',a.title+(a.unavailable?' · Unavailable':'')),button('Remove',()=>{special.splice(i,1);refreshSelection();}));specialList.append(li);});
    const introRow=el('div',undefined,'row-actions');introRow.append(el('span',intro?intro.title+(intro.unavailable?' · Unavailable':''):'No introduction selected'));if(intro)introRow.append(button('Remove',()=>{intro=null;refreshSelection();}));
    selected.replaceChildren(el('h3','Tracks · '+tracks.length+' · '+duration(tracks.reduce((sum,a)=>sum+a.durationSeconds,0))),tracks.length?list:el('p','Add music using the media picker.','muted'),el('h3','Mandatory introduction'),introRow,el('h3','Special jingles'),special.length?specialList:el('p','No special jingles selected.','muted'));
  }
  async function find(){
    const seq=++serial,type=mode.value;pickerStatus.textContent='Searching…';results.replaceChildren();
    try{const d=await read('/api/v1/library?'+new URLSearchParams({kind:type==='tracks'?'music':'jingle',search:search.value,limit:'30',offset:String(offset)}));if(seq!==serial)return;
      for(const a of d.items){const row=el('div',undefined,'picker-row');row.append(el('span',a.title+(a.artist?' · '+a.artist:'')+(a.quarantined?' · Quarantined':'')));const add=button(type==='intro'?'Select':'Add',()=>{if(type==='tracks'&&!tracks.some(t=>t.id===a.id))tracks.push(a);if(type==='intro')intro=a;if(type==='special'&&!special.some(t=>t.id===a.id))special.push(a);refreshSelection();});add.disabled=busy||a.quarantined;row.append(add);results.append(row);}
      pickerStatus.textContent=d.items.length?'Select available media.':'No matching media. Use the import buttons above to add audio.';
      const prev=button('Previous',()=>{offset=Math.max(0,offset-30);void find();}),next=button('Next',()=>{offset+=30;void find();});prev.disabled=busy||offset===0;next.disabled=busy||!d.hasMore;const nav=el('div',undefined,'row-actions');nav.append(prev,next);results.append(nav);
    }catch(e){if(seq===serial)pickerStatus.textContent=e.message;}
  }
  const filters=el('div',undefined,'filters');filters.append(mode,search,button('Search',()=>{offset=0;void find();}));mode.addEventListener('change',()=>{offset=0;void find();});search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();offset=0;void find();}});
  const importActions=el('div',undefined,'direct-imports');
  function afterImport(){offset=0;search.value='';void find();}
  function addTracks(assets){for(const a of assets)if(!tracks.some(t=>t.id===a.id))tracks.push(a);refreshSelection();}
  function addIntro(assets){if(assets.length)intro=assets[0];refreshSelection();}
  function addSpecial(assets){for(const a of assets)if(!special.some(t=>t.id===a.id))special.push(a);refreshSelection();}
  importActions.append(
    importButton(afterImport,{kind:'music',label:'Import songs',onImported:addTracks}),
    importButton(afterImport,{kind:'jingle',label:'Import introduction',single:true,onImported:addIntro}),
    importButton(afterImport,{kind:'jingle',label:'Import special jingles',onImported:addSpecial})
  );
  const picker=el('div',undefined,'playlist-picker');picker.append(el('h3','Add audio to this playlist'),el('p','Import files directly or select audio already in your library.','muted'),importActions,el('h3','Select existing audio'),filters,pickerStatus,results);
  ui.content.append(field('Playlist name',name),shuffle.label,fallback.label,picker,selected,field('General jingle every N completed songs (0 = off)',general),el('p',data.generalJingleCount?data.generalJingleCount+' general station jingles configured.':'General station jingles are not configured yet.','muted'),field('Special jingle every N completed songs (0 = off)',specialEvery));refreshSelection();void find();
  const save=button('Save playlist',async()=>{
    if(!name.value.trim()){ui.message('Enter a playlist name.',true);name.focus();return;}if(!tracks.length){ui.message('Import or select at least one song.',true);return;}if(!intro){ui.message('Import or select an introduction jingle.',true);return;}
    const generalEvery=general.value===''?NaN:Number(general.value),specialCadence=specialEvery.value===''?NaN:Number(specialEvery.value);
    if(![generalEvery,specialCadence].every(n=>Number.isInteger(n)&&n>=0&&n<=10000)){ui.message('Enter a valid jingle frequency.',true);return;}
    busy=true;++serial;ui.busy(true);
    try{const r=await write('playlist-save',{revision:data.revision,create:creating,fallback:fallback.input.checked,playlist:{id:name.value.trim(),tracks:tracks.map(a=>a.id),shuffle:shuffle.input.checked,introJingleId:intro.id,jingles:{generalEvery,specialEvery:specialCadence,specialIds:special.map(a=>a.id)}}});ui.changed();ui.message(r.pending?'Saved as pending configuration. It activates when the controller reaches a safe boundary.':'Playlist saved.');ui.content.inert=true;save.remove();}
    catch(e){ui.message(e.message,true);}finally{busy=false;ui.busy(false);}
  });ui.actions.prepend(save);
}
export function renderPlaylists(view,data,onRefresh){
  const section=el('div',undefined,'panel'),head=el('div',undefined,'filters');head.append(el('h2','Playlists'));
  const create=button('New playlist',()=>editor(data,onRefresh));create.disabled=data.pending;head.append(create);section.append(head);
  if(data.pending){const note=el('div',undefined,'panel');note.append(el('p','A configuration revision is pending. Editing is paused until it activates or is cancelled.','warn'),button('Cancel pending change',()=>{
    const ui=dialog('Cancel pending configuration','Discard the entire pending station configuration change, not just playlist changes.',onRefresh);const cancel=button('Discard pending change',async()=>{ui.busy(true);try{await write('playlist-cancel',{revision:data.pendingRevision});ui.changed();ui.message('Pending change cancelled.');cancel.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(cancel);
  }));section.append(note);}
  if(!data.playlists.length)section.append(el('p','No playlists yet. Select New playlist to import songs and an introduction directly.','muted'));
  for(const p of data.playlists){const row=el('div',undefined,'playlist-summary'),info=el('div');info.append(el('strong',p.id),el('p',p.trackCount+' tracks · '+(p.shuffle?'Shuffle':'Sequential first rotation')+(p.scheduled?' · Scheduled':'')+(data.fallbackId===p.id?' · Fallback':''),'muted'));
    const edit=button('Edit',async()=>{edit.disabled=true;try{const d=await read('/api/v1/playlists?'+new URLSearchParams({id:p.id}));if(d.pending)throw Error('Configuration pending. Refresh before editing.');editor(d,onRefresh);}catch(e){const ui=dialog('Unable to open playlist',e.message,onRefresh);void ui;}finally{edit.disabled=false;}});edit.disabled=data.pending;
    const remove=button('Delete',()=>{const ui=dialog('Delete playlist',p.id+' — remove this playlist only. Audio and history are retained.',onRefresh);const confirm=button('Delete playlist',async()=>{ui.busy(true);try{await write('playlist-delete',{id:p.id,revision:data.revision});ui.changed();ui.message('Playlist deletion saved.');confirm.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(confirm);});remove.disabled=data.pending||p.scheduled||data.fallbackId===p.id;row.append(info,edit,remove);section.append(row);}
  view.replaceChildren(section);
}
