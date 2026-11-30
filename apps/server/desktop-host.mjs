import { mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Console } from 'node:console';
import { once } from 'node:events';
import { join } from 'node:path';
import { readConfig } from './config.mjs';
try{
  if(!/^[a-f0-9]{32}$/.test(process.env.RADIOLAB_DESKTOP_SESSION??''))throw Error('Start using the desktop launcher.');
  const config=readConfig();await mkdir(config.dataDir,{recursive:true});
  const log=createWriteStream(join(config.dataDir,'desktop-host.log'),{flags:'a',mode:0o600});
  await once(log,'open');globalThis.console=new Console({stdout:log,stderr:log});
  await import('./main.mjs');
}catch(error){console.error('Desktop startup failed:',error.message);process.exitCode=1;}
