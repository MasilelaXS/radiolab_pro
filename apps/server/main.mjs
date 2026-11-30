import { readConfig } from './config.mjs';
import { createHost } from './host.mjs';
import { openStation } from './station.mjs';
import { remoteConfig } from './remote-auth.mjs';
import { desktopSession } from './desktop-session.mjs';

let station,desktop;
try {
  const local=readConfig();
  const remote=remoteConfig(process.env,local.port);
  const config={...local,remote};
  station = await openStation(config);
  desktop=desktopSession(config.dataDir,process.env.RADIOLAB_DESKTOP_SESSION);
  const server = await createHost(config,station);
  server.on('error', error => {
    console.error('RadioLab Pro host failed:', error.message);
    process.exitCode = 1;
    if(!server.listening) {station?.close();station=undefined;if(desktop)void desktop.close().catch(()=>{process.exitCode=1;});}
  });
  let stopping=false;
  function shutdown(){
    if(stopping)return;stopping=true;
    server.close(async error=>{
      if(error)process.exitCode=1;
      try{await server.shutdownPlayout();}catch{process.exitCode=1;console.error('Graceful playout shutdown incomplete.');}
      finally{station?.close();station=undefined;try{await desktop?.close();}catch{process.exitCode=1;}}
    });server.closeIdleConnections();
  }
  const origin=remote?.origin??'http://'+config.host+':'+config.port;
  server.listen(config.port,remote?.bind??config.host,()=>{
    console.log('RadioLab Pro: '+origin);
    if(desktop)void desktop.ready(origin).catch(error=>{console.error('Desktop readiness failed:',error.message);shutdown();});
  });
  desktop?.onStop(shutdown);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,shutdown);
} catch (error) {
  station?.close();
  try{await desktop?.close();}catch{}
  console.error('RadioLab Pro startup failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
