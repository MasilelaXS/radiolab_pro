import { dialog, write, importButton } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,control){const l=el('label',label,'field');l.append(control);return l;}
function option(select,value,label){const o=el('option',label);o.value=value;select.append(o);}
function edit(data,reload){
  const ui=dialog('Edit jingle policies','Set the general station pool and playlist-specific rules together. Zero disables periodic insertion.',reload);
  ui.content.className='playlist-editor';
  let general=structuredClone(data.general),policies=structuredClone(data.playlists),offset=0,serial=0,busy=false;
  const changed=new Set(),pool=el('div'),policy=el('div'),target=el('select'),playlist=el('select'),search=el('input'),results=el('div'),status=el('p',undefined,'muted');
  status.setAttribute('role','status');search.type='search';search.maxLength=200;search.placeholder='Search jingles';search.setAttribute('aria-label','Search jingles');
  option(target,'general','General station pool');if(policies.length){option(target,'intro','Selected playlist introduction');option(target,'special','Selected playlist special pool');}
  target.setAttribute('aria-label','Add jingle to');for(const p of policies)option(playlist,p.id,p.id);
  const current=()=>policies.find(p=>p.id===playlist.value);
  function list(items,remove){const wrap=el('div');for(const [i,a] of items.entries()){const row=el('div',undefined,'picker-row');row.append(el('span',a.title+(a.unavailable?' · Unavailable':'')),button('Remove',()=>{remove(i);render();}));wrap.append(row);}if(!items.length)wrap.append(el('p','No jingles selected.','muted'));return wrap;}
  function render(){
    pool.replaceChildren(el('h3','General station jingles · '+general.length),list(general,i=>general.splice(i,1)));
    policy.replaceChildren();const p=current();if(!p)return;
    const intro=el('p',p.intro.title+(p.intro.unavailable?' · Unavailable':''));
    const frequency=(key,label)=>{const n=el('input');n.type='number';n.min='0';n.max='10000';n.step='1';n.value=p[key];n.addEventListener('input',()=>{p[key]=n.value===''?NaN:Number(n.value);changed.add(p.id);});return field(label,n);};
    policy.append(el('h3','Mandatory introduction'),intro,el('h3','Special jingles'),list(p.special,i=>{p.special.splice(i,1);changed.add(p.id);}),frequency('generalEvery','General jingle every N completed songs'),frequency('specialEvery','Special jingle every N completed songs'));
  }
  async function find(){const seq=++serial;results.replaceChildren();status.textContent='Searching…';try{
    const r=await fetch('/api/v1/library?'+new URLSearchParams({kind:'jingle',limit:'30',offset:String(offset),search:search.value}),{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('Unable to retrieve jingles.');const d=await r.json();if(seq!==serial)return;
    for(const a of d.items){const row=el('div',undefined,'picker-row'),add=button('Select',()=>{const p=current();if(target.value==='general'){if(!general.some(x=>x.id===a.id))general.push(a);}else if(p){if(target.value==='intro')p.intro=a;else if(!p.special.some(x=>x.id===a.id))p.special.push(a);changed.add(p.id);}render();});add.disabled=busy||a.quarantined;row.append(el('span',a.title+(a.artist?' · '+a.artist:'')+(a.quarantined?' · Quarantined':'')),add);results.append(row);}
    const nav=el('div',undefined,'row-actions'),prev=button('Previous',()=>{offset=Math.max(0,offset-30);void find();}),next=button('Next',()=>{offset+=30;void find();});prev.disabled=busy||offset===0;next.disabled=busy||!d.hasMore;nav.append(prev,next);results.append(nav);status.textContent=d.items.length?'Choose a destination, then select a jingle.':'No matching jingles. Use Import jingles above.';
  }catch(e){if(seq===serial)status.textContent=e.message;}}
  playlist.addEventListener('change',render);search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();offset=0;void find();}});
  const upload=importButton(()=>{offset=0;search.value='';void find();},{kind:'jingle',label:'Import jingles',onImported:assets=>{
    const p=current();
    for(const a of assets){if(target.value==='general'){if(!general.some(x=>x.id===a.id))general.push(a);}else if(p){if(target.value==='intro')p.intro=a;else if(!p.special.some(x=>x.id===a.id))p.special.push(a);changed.add(p.id);}}
    render();
  }});
  const picker=el('div',undefined,'playlist-picker');picker.append(el('h3','Find jingles'),field('Add to',target),upload,search,button('Search',()=>{offset=0;void find();}),status,results);
  ui.content.append(pool);if(policies.length)ui.content.append(field('Playlist policy',playlist),policy);ui.content.append(picker);render();void find();
  const save=button('Save policies',async()=>{
    if(policies.some(p=>![p.generalEvery,p.specialEvery].every(x=>Number.isInteger(x)&&x>=0&&x<=10000))){ui.message('Enter valid whole-number frequencies.',true);return;}
    busy=true;++serial;ui.busy(true);try{const r=await write('jingle-save',{revision:data.revision,editToken:data.editToken,generalIds:general.map(a=>a.id),policies:policies.filter(p=>changed.has(p.id)).map(p=>({id:p.id,introId:p.intro.id,specialIds:p.special.map(a=>a.id),generalEvery:p.generalEvery,specialEvery:p.specialEvery}))});ui.changed();ui.message(r.pending?'Jingle policies staged for a safe playback boundary.':'Jingle policies saved.');ui.content.inert=true;save.remove();}catch(e){ui.message(e.message,true);}finally{busy=false;ui.busy(false);}
  });ui.actions.prepend(save);
}
export function renderJingles(view,data,reload){
  const section=el('div',undefined,'panel'),head=el('div',undefined,'filters'),editButton=button('Edit jingle policies',()=>edit(data,reload));editButton.disabled=false;head.append(el('h2','General station jingles'),importButton(reload,{kind:'jingle',label:'Import jingles'}),editButton);section.append(head,el('p','Used by playlist cadence and eligible post-advert transitions.','muted'));
  if(data.pending){const note=el('p','Latest jingle policies are saved; awaiting a safe playback boundary. ','warn');const a=el('a','Open playlists');a.href='#playlists';note.append(a);section.append(note);}
  const assetText=a=>a.title+(a.unavailable?' · Unavailable':'');
  for(const a of data.general)section.append(el('p',assetText(a),a.unavailable?'warn':undefined));if(!data.general.length)section.append(el('p','No station-wide jingles configured.','muted'));
  const psection=el('div',undefined,'panel');psection.append(el('h2','Playlist jingle policies'));
  for(const p of data.playlists){const row=el('div',undefined,'playlist-summary'),info=el('div');info.append(el('strong',p.id),el('p','Introduction: '+assetText(p.intro),p.intro.unavailable?'warn':'muted'),el('p','General cadence: '+(p.generalEvery||'Off')+' · Special cadence: '+(p.specialEvery||'Off'),'muted'),el('p','Special pool: '+(p.special.map(assetText).join(', ')||'None'),'muted'));row.append(info);psection.append(row);}if(!data.playlists.length)psection.append(el('p','Create a playlist to assign its introduction and special jingles.','muted'));
  psection.append(el('p','Use the Presenter Console to queue manual on-air jingles.','muted'));view.replaceChildren(section,psection);
}
