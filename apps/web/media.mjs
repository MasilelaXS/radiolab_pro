const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,control){const l=el('label',label);l.className='field';l.append(control);return l;}
export async function write(action,body,query=''){
  const auth=await fetch('/api/v1/operator-token',{cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(auth.status===401){location.replace('/login');throw Error('Session expired.');}
  if(!auth.ok)throw Error('Operator session unavailable.');
  const {token}=await auth.json(),upload=body instanceof File;
  const response=await fetch('/api/v1/media/'+action+query,{method:'POST',headers:{'Content-Type':upload?'application/octet-stream':'application/json','X-RadioLab-Token':token},body:upload?body:JSON.stringify(body),signal:AbortSignal.timeout(300000)});
  if(response.status===401){location.replace('/login');throw Error('Session expired.');}
  const result=await response.json();if(!response.ok)throw Error(result.error||'Media operation failed.');return result;
}
export function dialog(title,description,onRefresh){
  const d=el('dialog');d.className='media-dialog';const heading=el('h2',title);heading.id='media-dialog-title';d.setAttribute('aria-labelledby',heading.id);
  const content=el('div'),status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const actions=el('div');actions.className='dialog-actions';const close=button('Close',()=>d.close());actions.append(close);d.append(heading,el('p',description),content,status,actions);
  let busy=false,changed=false,disabledBefore=new Map();
  d.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  d.addEventListener('close',()=>{d.remove();if(changed)onRefresh();});
  document.body.append(d);d.showModal();
  return {content,status,actions,changed(){changed=true;},busy(value){busy=value;if(value){disabledBefore=new Map([...d.querySelectorAll('button,input,select')].map(c=>[c,c.disabled]));for(const c of disabledBefore.keys())c.disabled=true;}else{for(const [c,disabled] of disabledBefore)c.disabled=disabled;disabledBefore.clear();}},message(text,failed=false){status.textContent=text;status.className=failed?'bad':'muted';}};
}
export function importButton(onRefresh){return button('Import audio',()=>{
  const ui=dialog('Import audio','Choose authorised local files. Each file is validated independently. Maximum 128 MiB per file.',onRefresh);
  const kind=el('select');for(const [value,label] of [['music','Music'],['jingle','Jingles'],['advert','Adverts']]){const o=el('option',label);o.value=value;kind.append(o);}
  const files=el('input');files.type='file';files.multiple=true;files.accept='.mp3,.wav,.flac,.ogg,.opus,.aac,.m4a';
  const results=el('ul');results.className='import-results';ui.content.append(field('Media type',kind),field('Audio files',files),results);
  const start=button('Import selected files',async()=>{
    const selected=Array.from(files.files);if(!selected.length){ui.message('Choose at least one file.',true);return;}
    if(selected.length>100){ui.message('Choose no more than 100 files per batch.',true);return;}
    const type=kind.value;ui.busy(true);results.replaceChildren();let added=0,duplicates=0,failed=0;
    try{for(let i=0;i<selected.length;i++){
      const file=selected[i];ui.message('Importing '+(i+1)+' of '+selected.length+'…');
      try{if(!file.size||file.size>128*1024*1024)throw Error('File exceeds the allowed size or is empty.');const r=await write('import',file,'?'+new URLSearchParams({kind:type,name:file.name}));if(r.duplicate)duplicates++;else{added++;ui.changed();}results.append(el('li',file.name+' — '+(r.duplicate?'Already in library':'Imported')));}
      catch(e){failed++;const item=el('li',file.name+' — '+e.message);item.className='bad';results.append(item);}
    }ui.message(added+' imported · '+duplicates+' duplicates · '+failed+' failed',failed>0);files.value='';}finally{ui.busy(false);}
  });ui.actions.prepend(start);
});}
export function rowActions(asset,onRefresh){
  const group=el('div');group.className='row-actions';
  group.append(button('Edit',()=>{
    const ui=dialog('Edit metadata','Update the catalogue title and artist. The original audio file stays unchanged.',onRefresh);
    const title=el('input'),artist=el('input');title.value=asset.title;artist.value=asset.artist;title.maxLength=artist.maxLength=512;ui.content.append(field('Title',title),field('Artist',artist));
    const save=button('Save changes',async()=>{if(!title.value.trim()){ui.message('Title is required.',true);return;}ui.busy(true);try{await write('edit',{id:asset.id,title:title.value,artist:artist.value});ui.changed();ui.message('Metadata saved.');}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(save);
  }));
  const action=asset.archived?'restore':'archive';
  group.append(button(asset.archived?'Restore':'Archive',()=>{
    const ui=dialog(asset.archived?'Restore media':'Archive media',asset.title+' — '+(asset.archived?'Return to the active catalogue.':'Remove from the active catalogue without deleting the file or playback history.'),onRefresh);
    const confirm=button(asset.archived?'Restore':'Archive',async()=>{ui.busy(true);try{await write(action,{id:asset.id});ui.changed();ui.message('Media '+(asset.archived?'restored.':'archived.'));}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(confirm);
  }));
  if(asset.quarantined)group.append(button('Validate repair',()=>{
    const ui=dialog('Validate repaired media','Restore the original managed audio bytes first. RadioLab will check integrity, decoding, duration and silence before clearing quarantine.',onRefresh);
    const validate=button('Validate and restore',async()=>{ui.busy(true);try{await write('repair',{id:asset.id});ui.changed();ui.message('Quarantine cleared.');}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(validate);
  }));return group;
}
