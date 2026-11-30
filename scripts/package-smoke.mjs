import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import assert from 'node:assert/strict';
const source=resolve(process.argv[2]);
const load=p=>import(pathToFileURL(join(source,p)).href);
const {openStation}=await load('apps/server/station.mjs');
const {createHost}=await load('apps/server/host.mjs');
const dataDir=await mkdtemp(join(tmpdir(),'radiolab-smoke-'));
let station,server;
try {
  const config={dataDir,timezone:'Africa/Johannesburg',host:'127.0.0.1',port:8765};
  station=await openStation(config);
  server=await createHost(config,station);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const get=async path=>{const r=await fetch(origin+path,{signal:AbortSignal.timeout(10000)});assert.equal(r.status,200,path+' HTTP '+r.status);return r.json();};
  assert.equal((await fetch(origin+'/')).status,200);
  for(const path of ['health','station/status','workspace','library','playlists','schedule','jingles','campaigns','presenter','audio-settings','lifecycle','programming','history','auth/session'])await get('/api/v1/'+path);
  const {token}=await get('/api/v1/operator-token');
  const wave=Buffer.alloc(44+16000);wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(8000,24);wave.writeUInt32LE(16000,28);wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(16000,40);for(let i=0;i<8000;i++)wave.writeInt16LE(Math.round(4000*Math.sin(i*2*Math.PI*440/8000)),44+i*2);
  async function upload(kind){const r=await fetch(origin+'/api/v1/media/import?kind='+kind+'&name=Setup-test.wav',{method:'POST',headers:{Origin:origin,'X-RadioLab-Token':token,'Content-Type':'application/octet-stream'},body:wave,signal:AbortSignal.timeout(60000)});const d=await r.json();assert.equal(r.status,201,JSON.stringify(d));return d.asset.id;}
  const track=await upload('music'),intro=await upload('jingle');
  const r=await fetch(origin+'/api/v1/media/playlist-save',{method:'POST',headers:{Origin:origin,'X-RadioLab-Token':token,'Content-Type':'application/json'},body:JSON.stringify({revision:0,create:true,fallback:true,playlist:{id:'Setup Test',tracks:[track],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}})});
  const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));assert.equal((await get('/api/v1/playlists')).playlists.length,1);
  console.log('Station startup, management API, FFprobe imports and playlist save passed against temporary SQLite data.');
}finally{
  if(server)await new Promise(r=>{server.close(r);server.closeAllConnections();});station?.close();await rm(dataDir,{recursive:true,force:true});
}
