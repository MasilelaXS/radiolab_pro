import { dialog, write } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const order=[1,2,3,4,5,6,0];
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,control){const l=el('label',label,'field');l.append(control);return l;}
function select(values,value){const s=el('select');for(const [v,label] of values){const o=el('option',label);o.value=v;s.append(o);}s.value=value;return s;}
// Calendar projection only; server scheduler remains authoritative.
export function weeklyColumns(slots){
  const columns=Array.from({length:7},()=>[]);
  for(const s of slots.filter(s=>s.kind==='weekly'))for(const day of s.days){
    if(s.end>s.start)columns[day].push({slot:s,start:s.start,end:s.end,continuation:false});
    else{
      columns[day].push({slot:s,start:s.start,end:'24:00',continuation:false});
      if(s.end!=='00:00')columns[(day+1)%7].push({slot:s,start:'00:00',end:s.end,continuation:true});
    }
  }
  return order.map(day=>({day,entries:columns[day].sort((a,b)=>a.start.localeCompare(b.start))}));
}
function editor(data,slot,reload){
  const ui=dialog(slot?'Edit programme':'New programme','Use station-local times. Date overrides take priority over weekly programmes.',reload);
  const playlist=select(data.playlists.map(p=>[p.id,p.id]),slot?.playlistId??data.playlists[0]?.id??'');
  const kind=select([['weekly','Weekly recurring'],['date','Special date override']],slot?.kind??'weekly');
  const start=el('input'),end=el('input'),date=el('input');start.type=end.type='time';date.type='date';start.value=slot?.start??'08:00';end.value=slot?.end??'14:00';date.value=slot?.date??'';
  const weekly=el('fieldset',undefined,'schedule-days');weekly.append(el('legend','Repeat on'));const checks=[];
  for(const day of order){const c=el('input');c.type='checkbox';c.checked=slot?.days?.includes(day)??false;checks.push([day,c]);const l=el('label');l.append(c,document.createTextNode(days[day]));weekly.append(l);}
  const dated=field('Override date',date),hint=el('p',undefined,'muted');
  function update(){weekly.hidden=kind.value!=='weekly';dated.hidden=kind.value!=='date';hint.textContent=start.value===end.value?'Same start and end means a 24-hour programme.':end.value<start.value?'Overnight programme: ends on the following day.':'Ends on the same day.';}
  for(const c of [kind,start,end])c.addEventListener('change',update);
  ui.content.append(field('Playlist',playlist),field('Schedule type',kind),weekly,dated,field('Start time',start),field('End time',end),hint);update();
  const save=button('Save programme',async()=>{
    const selected=checks.filter(([,c])=>c.checked).map(([day])=>day);
    if(!playlist.value||!start.value||!end.value||(kind.value==='weekly'?!selected.length:!date.value)){ui.message('Complete the playlist, times and recurrence or date.',true);return;}
    ui.busy(true);
    try{const r=await write('schedule-save',{revision:data.revision,slot:{...(slot?{id:slot.id}:{}),playlistId:playlist.value,kind:kind.value,start:start.value,end:end.value,...(kind.value==='weekly'?{days:selected}:{date:date.value})}});ui.changed();ui.message(r.pending?'Saved as pending configuration. Changes activate at a safe playback boundary.':'Programme saved.');ui.content.inert=true;save.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}
  });ui.actions.prepend(save);
}
function remove(data,slot,reload){const ui=dialog('Remove programme',slot.playlistId+' — remove this schedule slot, not its playlist or audio.',reload);const confirm=button('Remove programme',async()=>{ui.busy(true);try{const r=await write('schedule-delete',{revision:data.revision,id:slot.id});ui.changed();ui.message(r.pending?'Removal staged for a safe boundary.':'Programme removed.');confirm.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(confirm);}
export function renderSchedule(view,data,reload){
  const section=el('div',undefined,'panel'),head=el('div',undefined,'filters');head.append(el('h2','Weekly programmes'));const create=button('New programme',()=>editor(data,null,reload));create.disabled=data.pending||!data.playlists.length;head.append(create);section.append(head,el('p','Station timezone: '+data.timezone+' · Blank periods continue the previous programme; cold-start fallback: '+(data.fallbackId??'Not configured'),'muted'));
  if(!data.playlists.length)section.append(el('p','Create a playlist before adding a programme.','muted'));
  if(data.pending){const note=el('p','A configuration change is pending. Refresh after activation or manage pending changes on the Playlists page. ','warn');const link=el('a','Open playlists');link.href='#playlists';note.append(link);section.append(note);}
  const card=(slot,label)=>{const item=el('div',undefined,'schedule-card');item.append(el('strong',slot.playlistId),el('small',label));const edit=button('Edit',()=>editor(data,slot,reload)),del=button('Remove',()=>remove(data,slot,reload));edit.disabled=del.disabled=data.pending;const actions=el('div',undefined,'row-actions');actions.append(edit,del);item.append(actions);return item;};
  const wrap=el('div',undefined,'schedule-scroll'),grid=el('div',undefined,'schedule-grid');
  for(const col of weeklyColumns(data.slots)){const day=el('section',undefined,'schedule-column');day.append(el('h3',days[col.day]));for(const entry of col.entries)day.append(card(entry.slot,entry.start+'–'+entry.end+(entry.continuation?' · Continued':'')));if(!col.entries.length)day.append(el('p','No slots','muted'));grid.append(day);}wrap.append(grid);section.append(wrap);
  const overrides=el('section',undefined,'panel');overrides.append(el('h2','Special date overrides'),el('p','Override weekly programmes during the selected interval.','muted'));
  const dated=data.slots.filter(s=>s.kind==='date').sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
  for(const slot of dated)overrides.append(card(slot,slot.date+' · '+slot.start+'–'+slot.end+(slot.end<=slot.start?' (next day)':'')));if(!dated.length)overrides.append(el('p','No special-date overrides.','muted'));
  view.replaceChildren(section,overrides);
}
