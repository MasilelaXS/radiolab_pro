import { write } from './media.mjs';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function field(label,c){const l=el('label',label,'field');l.append(c);return l;}
function option(s,value,label){const o=el('option',label);o.value=value;s.append(o);}
function numeric(value,min,max){const n=el('input');n.type='number';n.min=min;n.max=max;n.step='1';n.value=value;return n;}
export function renderAudioSettings(view,data,reload){
  const section=el('section',undefined,'panel'),form=el('div',undefined,'audio-form'),s=data.settings;
  let outputs=s.output?[s.output]:[],microphones=s.microphone?[s.microphone]:[],busy=false;
  const output=el('select'),mic=el('select'),gain=numeric(s.micGainDb,-24,18),duck=numeric(s.duckDb,-36,0),retries=numeric(s.outputRetries,0,10),fade=numeric(s.musicFade??4,0,5),status=el('p',undefined,'muted');
  status.setAttribute('role','status');
  const outputKey=d=>JSON.stringify([d.id,d.name,d.hostApi]);
  function populate(o,m){output.replaceChildren();mic.replaceChildren();option(output,'','System default (FFplay)');for(const d of outputs)option(output,outputKey(d),d.name+' · '+d.hostApi+' · #'+d.id);output.value=o;option(mic,'','Disabled');for(const d of microphones)option(mic,d,d);mic.value=m;}
  populate(s.output?outputKey(s.output):'',s.microphone??'');
  function setBusy(value){busy=value;for(const c of section.querySelectorAll('button,input,select'))c.disabled=value;}
  const discover=button('Discover devices',async()=>{
    if(busy)return;const oldOutput=output.value,oldMic=mic.value;setBusy(true);status.textContent='Discovering audio devices…';status.className='muted';
    try{const r=await fetch('/api/v1/audio-devices',{cache:'no-store',signal:AbortSignal.timeout(15000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Discovery failed.');
      const previous=outputs.find(x=>outputKey(x)===oldOutput);
      outputs=d.outputs;if(previous&&!outputs.some(x=>outputKey(x)===oldOutput))outputs=[...outputs,previous];
      microphones=[...new Set([...d.microphones,...(oldMic?[oldMic]:[])])];populate(oldOutput,oldMic);
      status.textContent=(d.outputAvailable?'Output devices: '+d.outputs.length:'Optional Python sounddevice output discovery unavailable')+' · '+(d.microphoneAvailable?'Microphones: '+d.microphones.length:'Microphone discovery unavailable')+'. Previously selected devices may no longer be connected.';
    }catch(e){status.textContent=e.message;status.className='bad';}finally{setBusy(false);}
  });
  const save=button('Save audio settings',async()=>{
    if(busy)return;if([gain,duck,retries,fade].some(n=>!n.value||!n.checkValidity())){status.textContent='Check the gain, ducking and retry ranges.';status.className='bad';return;}
    const selected=output.value?outputs.find(d=>outputKey(d)===output.value):null;
    setBusy(true);status.textContent='Saving…';status.className='muted';
    try{const r=await write('audio-settings-save',{revision:data.revision,settings:{output:selected,microphone:mic.value||null,micGainDb:Number(gain.value),duckDb:Number(duck.value),outputRetries:Number(retries.value),musicFade:Number(fade.value)}});data=r;status.textContent='Saved. Restart playout to apply these settings. Microphone starts muted.';status.className='good';}catch(e){status.textContent=e.message;status.className='bad';}finally{setBusy(false);}
  });
  section.append(el('h2','Audio devices'),el('p','Saved preferences apply on the next normal playout startup, not to the current on-air session.','muted'),discover,form);
  form.append(field('Output device',output),field('Microphone device',mic),el('h2','Mixer and recovery'),field('Microphone gain (dB)',gain),field('Music ducking (dB)',duck),field('Music crossfade duration (seconds)',fade),field('Output recovery retries',retries),el('p','48 kHz · Stereo · 16-bit PCM. The microphone always starts muted unless explicitly enabled by a CLI flag. Use the Presenter Console for temporary on-air adjustments.','muted'),save,status);
  view.replaceChildren(section);
}
