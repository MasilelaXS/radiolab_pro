import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readCredential, createRemoteAuth } from './remote-auth.mjs';
import { readFile } from 'node:fs/promises';
import { artworkService } from './artwork.mjs';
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
  ['/icons.mjs', ['icons.mjs', 'text/javascript; charset=utf-8']],
  ['/media.mjs', ['media.mjs', 'text/javascript; charset=utf-8']],
  ['/playlists.mjs', ['playlists.mjs', 'text/javascript; charset=utf-8']],
  ['/schedule.mjs', ['schedule.mjs', 'text/javascript; charset=utf-8']],
  ['/jingles.mjs', ['jingles.mjs', 'text/javascript; charset=utf-8']],
  ['/campaigns.mjs', ['campaigns.mjs', 'text/javascript; charset=utf-8']],
  ['/presenter.mjs', ['presenter.mjs', 'text/javascript; charset=utf-8']],
  ['/audio-settings.mjs', ['audio-settings.mjs', 'text/javascript; charset=utf-8']],
  ['/lifecycle.mjs', ['lifecycle.mjs', 'text/javascript; charset=utf-8']],
  ['/login', ['login.html', 'text/html; charset=utf-8']],
  ['/login.mjs', ['login.mjs', 'text/javascript; charset=utf-8']],
]);
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};
export async function createHost(config, station) {
  const startedAt = new Date().toISOString();
  const remote=config.remote??null;
  const auth=remote?createRemoteAuth(await readCredential(config.dataDir),remote.origin):null;
  const tls=remote?{cert:await readFile(remote.cert),key:await readFile(remote.key),minVersion:'TLSv1.2'}:null;
  const assets = new Map();
  for (const [url, [file, type]] of routes) {
    assets.set(url, { type, body: await readFile(new URL(`../web/${file}`, import.meta.url)) });
  }
  const presenter=config.dataDir?presenterClient(config.dataDir):null;
  const lifecycle=station&&presenter?createLifecycle(config,station,presenter):null;
  const mediaRoute=createMediaRoutes(station,{timezone:config.timezone,presenter,lifecycle,audioSettings:config.dataDir?audioSettingsService(config.dataDir,{outputs:listOutputDevices,microphones:listMicrophones}):null});
  const artwork=artworkService(station);
  const handler=async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...(remote?{'Strict-Transport-Security':'max-age=86400'}:{}), ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const allowedHost=remote?.host??'127.0.0.1:'+res.socket.localPort;
    if(req.headers.host!==allowedHost||!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return send(403,'text/plain','Forbidden');
    const origin=remote?.origin??'http://'+allowedHost;
    const json=(status,body,extra)=>send(status,'application/json; charset=utf-8',JSON.stringify(body),extra);
    let url;try{url=new URL(req.url,origin);}catch{return send(400,'text/plain','Invalid URL');}
    if(auth){
      try{const result=await auth.route(req,url.pathname);if(result)return json(result.status,result.body,result.headers);}catch{return json(503,{error:'Authentication service unavailable.'});}
      const publicAsset=['GET','HEAD'].includes(req.method)&&['/login','/login.mjs','/styles.css','/icons.mjs'].includes(req.url);
      if(!publicAsset&&!auth.authenticated(req)){
        if(req.url==='/'&&['GET','HEAD'].includes(req.method))return send(302,'text/plain','Sign in required',{Location:'/login'});
        return json(401,{error:'Authentication required.'});
      }
    }else{
      if(req.url==='/api/v1/auth/session'&&['GET','HEAD'].includes(req.method))return json(200,{enabled:false,authenticated:true});
      if(req.url==='/login'||req.url==='/login.mjs')return send(404,'text/plain','Not found');
    }
    if(req.method==='GET'&&url.pathname==='/api/v1/configuration-revision'&&station){
      try{return json(200,{stamp:station.db.configurationStamp()});}catch{return json(503,{error:'Configuration unavailable'});}
    }
    if(['GET','HEAD'].includes(req.method)&&url.pathname==='/api/v1/artwork'){
      try{
        const body=await artwork(url.searchParams.get('id'));
        return body?send(200,'image/jpeg',body,{'Cache-Control':'private, max-age=86400'}):send(404,'text/plain','No embedded artwork',{'Cache-Control':'private, max-age=300'});
      }catch(error){
        console.warn('Artwork extraction failed:',error.message);
        return send(503,'text/plain','Artwork temporarily unavailable',{'Retry-After':'2','Cache-Control':'no-store'});
      }
    }
    if(req.method==='GET'&&url.pathname==='/api/v1/studio-telemetry'){
      return json(200,presenter?await presenter.telemetry():{connected:false,studio:null});
    }
    try {
      const result=await mediaRoute(req,url,origin);
      if(result)return json(result.status,result.body);
    }catch{return json(503,{error:'Media service unavailable'});}
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD' });
    if (req.url === '/api/v1/health') {
      return json(200,{ status: 'ready', service: 'radiolab-pro', startedAt, timezone: config.timezone, engine: 'not-installed', build: 'playlist-playback-r8' });
    }
    if (req.url === '/api/v1/station/status' && station) {
      try { return json(200,station.status()); }
      catch { return json(503,{storage:'unavailable'}); }
    }
    try {
      const result=workspaceRoute(station,url,config.timezone);
      if(result)return json(result.status,result.body);
    }catch{return json(503,{error:'Station storage unavailable'});}
    const asset = assets.get(req.url);
    if (!asset) return send(404, 'text/plain', 'Not found');
    return send(200, asset.type, asset.body);
  };
  const server=tls?createHttpsServer(tls,handler):createServer(handler);
  server.shutdownPlayout=()=>lifecycle?.shutdown();
  return server;
}
