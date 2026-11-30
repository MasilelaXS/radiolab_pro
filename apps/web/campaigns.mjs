import { dialog, write } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,c){const l=el('label',label,'field');l.append(c);return l;}
function input(type,value){const n=el('input');n.type=type;n.value=value;return n;}
async function read(path){const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(5000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load advertising data.');return d;}
const windowLabel=w=>w.start===w.end?'All day':w.start+'–'+w.end+(w.end<w.start?' (overnight)':'');
function edit(data,c,reload){
  const ui=dialog(c?'Edit campaign':'New campaign','Set inclusive campaign dates, daily playback targets and permitted station-local hours. Audio stays linked to its campaign identity.',reload);
  const name=input('text',c?.name??'');name.maxLength=128;
  const from=input('date',c?.validFrom??data.today),until=input('date',c?.validUntil??data.today),target=input('number',c?.dailyTarget??5);target.min='1';target.max='10000';target.step='1';
  let asset=c?{id:c.assetId,title:c.title}:null,windows=structuredClone(c?.windows??[{start:'00:00',end:'00:00'}]);
  const chosen=el('p',asset?asset.title:'No audio selected','muted'),rows=el('div');
  ui.content.append(field('Campaign name',name),el('h3','Advertisement audio'),chosen);
  if(!c){
    const search=input('search',''),results=el('div'),status=el('p',undefined,'muted');search.placeholder='Search advertisements';search.setAttribute('aria-label','Search advertisements');search.maxLength=200;status.setAttribute('role','status');let offset=0,serial=0;
    async function find(){const seq=++serial;results.replaceChildren();status.textContent='Searching…';try{const d=await read('/api/v1/library?'+new URLSearchParams({kind:'advert',search:search.value,limit:'30',offset:String(offset)}));if(seq!==serial)return;
      for(const a of d.items){const row=el('div',undefined,'picker-row'),select=button('Select',()=>{asset=a;chosen.textContent=a.title;if(!name.value)name.value=a.title.slice(0,128);});select.disabled=a.quarantined;row.append(el('span',a.title+(a.quarantined?' · Quarantined':'')),select);results.append(row);}
      const nav=el('div',undefined,'row-actions'),prev=button('Previous',()=>{offset=Math.max(0,offset-30);void find();}),next=button('Next',()=>{offset+=30;void find();});prev.disabled=offset===0;next.disabled=!d.hasMore;nav.append(prev,next);results.append(nav);status.textContent=d.items.length?'Select an available advertisement.':'Import advertisement audio in the Media Library first.';
    }catch(e){if(seq===serial)status.textContent=e.message;}}
    const controls=el('div',undefined,'filters');controls.append(search,button('Search',()=>{offset=0;void find();}));search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();offset=0;void find();}});const picker=el('div',undefined,'playlist-picker');picker.append(controls,status,results);ui.content.append(picker);void find();
  }
  function renderWindows(){rows.replaceChildren();windows.forEach((w,i)=>{const a=input('time',w.start),b=input('time',w.end),row=el('div',undefined,'campaign-window');a.addEventListener('input',()=>w.start=a.value);b.addEventListener('input',()=>w.end=b.value);const remove=button('Remove',()=>{windows.splice(i,1);renderWindows();});remove.disabled=windows.length===1;row.append(field('Start',a),field('End',b),remove);rows.append(row);});}
  ui.content.append(field('Start date',from),field('Expiry date (inclusive)',until),field('Completed plays per day',target),el('h3','Allowed broadcasting hours'),el('p','Same start and end means all day. An earlier end means overnight.','muted'),rows,button('Add time window',()=>{if(windows.length<24){windows.push({start:'08:00',end:'17:00'});renderWindows();}else ui.message('Maximum 24 time windows.',true);}));renderWindows();
  const save=button('Save campaign',async()=>{
    if(!name.value.trim()||!asset||!from.value||!until.value||from.value>until.value||!Number.isInteger(Number(target.value))||Number(target.value)<1||Number(target.value)>10000||windows.some(w=>!w.start||!w.end)){ui.message('Complete the campaign details and allowed hours.',true);return;}
    ui.busy(true);ui.content.inert=true;try{const r=await write('campaign-save',{revision:data.revision,editToken:data.editToken,campaign:{...(c?{id:c.id}:{}),name:name.value,assetId:asset.id,validFrom:from.value,validUntil:until.value,dailyTarget:Number(target.value),windows}});ui.changed();ui.message(r.pending?'Campaign staged for a safe playback boundary.':'Campaign saved.');save.remove();}catch(e){ui.content.inert=false;ui.message(e.message,true);}finally{ui.busy(false);}
  });ui.actions.prepend(save);
}
function confirmChange(data,c,reload){
  const ui=dialog('Remove campaign',c.name+' — stop future scheduling. Audio and actual playback records are retained, but this campaign will no longer appear in the current-config report. Keep expired campaigns if their reports are still needed.',reload);
  const b=button('Remove campaign',async()=>{ui.busy(true);try{const r=await write('campaign-delete',{id:c.id,revision:data.revision,editToken:data.editToken});ui.changed();ui.message(r.pending?'Removal staged.':'Campaign removed.');b.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(b);
}
function breakLimit(data,reload){
  const ui=dialog('Commercial break limit','Maximum different campaigns in one commercial break. The engine inserts each required post-advert jingle.',reload);
  const limit=input('number',data.maxAdsPerBreak);limit.min='1';limit.max='100';limit.step='1';ui.content.append(field('Maximum advertisements per break',limit));
  const b=button('Save limit',async()=>{ui.busy(true);try{const r=await write('campaign-limit',{revision:data.revision,editToken:data.editToken,maxAdsPerBreak:Number(limit.value)});ui.changed();ui.message(r.pending?'Break limit staged.':'Break limit saved.');b.remove();ui.content.inert=true;}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(b);
}
export function renderCampaigns(view,data,reload){
  const section=el('div',undefined,'panel'),head=el('div',undefined,'filters'),create=button('New campaign',()=>edit(data,null,reload)),limit=button('Edit break limit',()=>breakLimit(data,reload));create.disabled=limit.disabled=false;head.append(el('h2','Advertising campaigns'),create,limit);section.append(head,el('p','Maximum '+data.maxAdsPerBreak+' adverts per break · '+data.timezone,'muted'));
  if(data.pending)section.append(el('p','Latest campaign changes are saved; awaiting a safe playback boundary.','warn'));
  for(const c of data.campaigns){const row=el('div',undefined,'playlist-summary'),info=el('div');info.append(el('strong',c.name),el('p',c.status+(c.unavailable?' · Audio unavailable':'')+' · '+c.title,c.unavailable?'warn':'muted'),el('p',c.validFrom+' to '+c.validUntil+' · '+c.dailyTarget+' plays/day','muted'),el('p',c.windows.map(windowLabel).join(', '),'muted'));const e=button('Edit',()=>edit(data,c,reload)),remove=button('Remove',()=>confirmChange(data,c,reload));e.disabled=remove.disabled=false;row.append(info,e,remove);section.append(row);}if(!data.campaigns.length)section.append(el('p','No advertising campaigns configured.','muted'));
  const report=el('section',undefined,'panel'),day=input('date',data.date),status=el('p',undefined,'muted'),tableWrap=el('div',undefined,'table-wrap');day.setAttribute('aria-label','Report date');status.setAttribute('role','status');
  function show(d){const table=el('table'),thead=el('thead'),h=el('tr');for(const label of ['Campaign','Completed','Target','Remaining']){const th=el('th',label);th.scope='col';h.append(th);}thead.append(h);table.append(thead);const body=el('tbody');for(const c of d.campaigns){const row=el('tr');for(const value of [c.name,c.completed,c.target??'Not scheduled',c.remaining??'—'])row.append(el('td',value));body.append(row);}table.append(body);tableWrap.replaceChildren(d.campaigns.length?table:el('p','No configured campaigns.','muted'));status.textContent='Report date: '+d.date;}
  let serial=0;const run=button('View report',async()=>{if(!day.value)return;const seq=++serial;run.disabled=true;status.textContent='Loading report…';try{const d=await read('/api/v1/campaigns?'+new URLSearchParams({date:day.value}));if(seq===serial)show(d);}catch(e){if(seq===serial)status.textContent=e.message;}finally{if(seq===serial)run.disabled=false;}});
  const filters=el('div',undefined,'filters');filters.append(day,run);report.append(el('h2','Daily performance'),el('p','Actual completed local plays against currently configured targets. Historical target versions and removed campaigns are not included.','muted'),filters,status,tableWrap);show(data);view.replaceChildren(section,report);
}
