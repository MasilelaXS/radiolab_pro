import { write, dialog } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
let notice='',failed=false;
const labels={starting:'Starting playout',connecting:'Waiting for control connection',running:'Playout connected',stopping:'Stopping playout',external:'Independent playout connected','recovery-required':'Ownership recovery required',failed:'Playout process failed',stopped:'Station stopped'};
export function renderLifecycle(view,data,reload){
  const section=el('section',undefined,'panel'),feedback=el('p',notice,failed?'bad':'muted');feedback.setAttribute('role','status');
  const status=labels[data.phase]??'Unknown state';
  section.append(el('h2','Station lifecycle'),el('div',status,'hero-title'),el('p',data.connected?'Live local control connection available.':'No live control connection.','muted'),el('p',data.configured?'Programming configured.':'Create a playlist and schedule or fallback before starting.','muted'));
  if(data.phase==='recovery-required')section.append(el('p','An ownership record remains without a live control connection. Verify that the old playout process is fully stopped before using the documented CLI recovery procedure. Automatic takeover is disabled.','warn'));
  if(data.lastExit)section.append(el('p','Last process exit: '+(data.lastExit.clean?'Clean':('Failed (code '+(data.lastExit.code??'unknown')+')'))+' · '+data.lastExit.at,data.lastExit.clean?'muted':'bad'));
  if(data.phase==='failed'||data.phase==='recovery-required')section.append(el('p','Inspect playout.log in the local station data directory and resolve the cause before retrying.','muted'));
  async function execute(action,body){
    section.dataset.lifecycleBusy='true';for(const b of section.querySelectorAll('button'))b.disabled=true;
    try{const r=await write(action,body);notice=r.message;failed=false;}catch(e){notice=e.message;failed=true;}
    finally{delete section.dataset.lifecycleBusy;reload();}
  }
  const start=button('Start station',()=>void execute('station-start',{}));start.disabled=!data.canStart;
  const stop=button('Stop station',()=>{
    const ui=dialog('Stop station','Stop local playout cooperatively. The current item may be interrupted and will not be counted as completed.',reload);
    const confirm=button('Request stop',async()=>{ui.busy(true);try{const r=await write('station-stop',{launchId:data.launchId,session:data.session});ui.message(r.message);ui.changed();confirm.remove();}catch(e){ui.message(e.message,true);}finally{ui.busy(false);}});ui.actions.prepend(confirm);
  });stop.disabled=!data.canStop;
  const buttons=el('div',undefined,'row-actions');buttons.append(start,stop);section.append(buttons,feedback,el('p','Closing this browser tab does not stop the station. Stopping the management host requests graceful shutdown of its managed child. Local connection does not confirm listener delivery.','muted'));
  view.replaceChildren(section);
}
