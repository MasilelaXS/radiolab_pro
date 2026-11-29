import { setTimeout as sleep } from 'node:timers/promises';

// Every attempt must own and clean up its controller and output before returning.
// Retry only an identified output fault, never storage or application failures.
export async function superviseOutput(run,{signal,maxRetries=3,baseDelayMs=1000,onRetry=()=>{},wait=(ms,s)=>sleep(ms,undefined,{signal:s})}={}){
  if(!Number.isSafeInteger(maxRetries)||maxRetries<0||maxRetries>10||!Number.isSafeInteger(baseDelayMs)||baseDelayMs<1||baseDelayMs>60000)throw Error('Invalid output recovery settings');
  for(let attempt=0;!signal?.aborted;attempt++){
    try{return await run(attempt);}
    catch(error){
      if(signal?.aborted)return;
      if(error.code!=='RADIOLAB_SINK'||attempt>=maxRetries)throw error;
      const delay=Math.min(60000,baseDelayMs*2**attempt);onRetry({attempt:attempt+1,delay,reason:error.message});
      try{await wait(delay,signal);}catch(e){if(signal?.aborted)return;throw e;}
    }
  }
}
