import { readConfig } from './config.mjs';
import { createHost } from './host.mjs';
import { openStation } from './station.mjs';
import { remoteConfig } from './remote-auth.mjs';

let station;
try {
  const local=readConfig();
  const remote=remoteConfig(process.env,local.port);
  const config={...local,remote};
  station = await openStation(config);
  const server = await createHost(config,station);
  server.on('error', error => {
    console.error('RadioLab Pro host failed:', error.message);
    process.exitCode = 1;
    if(!server.listening) {station.close();station=undefined;}
  });
  server.listen(config.port,remote?.bind??config.host,()=>console.log('RadioLab Pro: '+(remote?.origin??'http://'+config.host+':'+config.port)));
  let stopping=false;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      if(stopping)return;stopping=true;
      server.close(async error => { if (error) process.exitCode = 1; try{await server.shutdownPlayout();}catch{process.exitCode=1;console.error('Graceful playout shutdown incomplete.');}finally{station?.close();station=undefined;} });
      server.closeIdleConnections();
    });
  }
} catch (error) {
  station?.close();
  console.error('RadioLab Pro startup failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
