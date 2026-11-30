import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { workspaceRoute } from './workspace.mjs';
import { createMediaRoutes } from './media.mjs';
import { presenterClient } from './presenter-control.mjs';
import { audioSettingsService } from './audio-settings.mjs';
import { createLifecycle } from './lifecycle.mjs';
import { listOutputDevices } from '../../packages/audio-engine/src/output-device.mjs';
import { listMicrophones } from '../../packages/audio-engine/src/microphone.mjs';
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/media.mjs', ['media.mjs', 'text/javascript; charset=utf-8']],
  ['/playlists.mjs', ['playlists.mjs', 'text/javascript; charset=utf-8']],
  ['/schedule.mjs', ['schedule.mjs', 'text/javascript; charset=utf-8']],
  ['/jingles.mjs', ['jingles.mjs', 'text/javascript; charset=utf-8']],
  ['/campaigns.mjs', ['campaigns.mjs', 'text/javascript; charset=utf-8']],
  ['/presenter.mjs', ['presenter.mjs', 'text/javascript; charset=utf-8']],
  ['/audio-settings.mjs', ['audio-settings.mjs', 'text/javascript; charset=utf-8']],
  ['/lifecycle.mjs', ['lifecycle.mjs', 'text/javascript; charset=utf-8']],
]);
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
export async function createHost(config, station) {
  const startedAt = new Date().toISOString();
  const assets = new Map();
  for (const [url, [file, type]] of routes) {
    assets.set(url, { type, body: await readFile(new URL(`../web/${file}`, import.meta.url)) });
  }
  const presenter=config.dataDir?presenterClient(config.dataDir):null;
  const lifecycle=station&&presenter?createLifecycle(config,station,presenter):null;
  const mediaRoute=createMediaRoutes(station,{timezone:config.timezone,presenter,lifecycle,audioSettings:config.dataDir?audioSettingsService(config.dataDir,{outputs:listOutputDevices,microphones:listMicrophones}):null});
  const server=createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const allowedHost = `127.0.0.1:${res.socket.localPort}`;
    if (req.headers.host !== allowedHost) return send(403, 'text/plain', 'Forbidden');
    const json=(status,body)=>send(status,'application/json; charset=utf-8',JSON.stringify(body));
    try {
      const result=await mediaRoute(req,new URL(req.url,'http://'+allowedHost),'http://'+allowedHost);
      if(result)return json(result.status,result.body);
    }catch{return json(503,{error:'Media service unavailable'});}
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD' });
    if (req.url === '/api/v1/health') {
      return json(200,{ status: 'ready', service: 'radiolab-pro', startedAt, timezone: config.timezone, engine: 'not-installed' });
    }
    if (req.url === '/api/v1/station/status' && station) {
      try { return json(200,station.status()); }
      catch { return json(503,{storage:'unavailable'}); }
    }
    try {
      const result=workspaceRoute(station,new URL(req.url,'http://'+allowedHost),config.timezone);
      if(result)return json(result.status,result.body);
    }catch{return json(503,{error:'Station storage unavailable'});}
    const asset = assets.get(req.url);
    if (!asset) return send(404, 'text/plain', 'Not found');
    return send(200, asset.type, asset.body);
  });
  server.shutdownPlayout=()=>lifecycle?.shutdown();
  return server;
}
