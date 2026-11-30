import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { isIP } from 'node:net';
const derive=promisify(scrypt);
const hash=(password,salt)=>derive(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
const credentialPath=dir=>join(dir,'remote-credential.json');
export function remoteConfig(env,port){
  if(!env.RADIOLAB_REMOTE_ORIGIN)return null;
  const u=new URL(env.RADIOLAB_REMOTE_ORIGIN),bind=env.RADIOLAB_REMOTE_BIND,cert=env.RADIOLAB_TLS_CERT,key=env.RADIOLAB_TLS_KEY;
  if(u.protocol!=='https:'||u.origin!==env.RADIOLAB_REMOTE_ORIGIN||Number(u.port||443)!==port||!isIP(bind??'')||!cert||!key||!isAbsolute(cert)||!isAbsolute(key))throw Error('Remote access requires an exact HTTPS origin matching the port, explicit bind IP and absolute TLS certificate/key paths.');
  return {origin:u.origin,host:u.host,bind,cert,key};
}
export async function provisionCredential(dir){
  await mkdir(dir,{recursive:true,mode:0o700});
  const password=randomBytes(24).toString('base64url'),salt=randomBytes(32),digest=await hash(password,salt);
  const path=credentialPath(dir),temp=path+'.'+randomBytes(12).toString('hex')+'.tmp';
  try{await writeFile(temp,JSON.stringify({version:1,salt:salt.toString('hex'),digest:digest.toString('hex')}),{flag:'wx',mode:0o600,flush:true});await rename(temp,path);}finally{await rm(temp,{force:true});}
  return password;
}
export async function readCredential(dir){
  const d=JSON.parse(await readFile(credentialPath(dir),'utf8'));
  if(d.version!==1||typeof d.salt!=='string'||!/^[a-f0-9]{64}$/.test(d.salt)||typeof d.digest!=='string'||!/^[a-f0-9]{128}$/.test(d.digest))throw Error('Invalid remote credential. Provision a password before enabling remote access.');
  return {salt:Buffer.from(d.salt,'hex'),digest:Buffer.from(d.digest,'hex')};
}
const cookieName='__Host-radiolab';
const cookie=(value,age)=>cookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
const invalidCookie=cookie('',0);
export function createRemoteAuth(credential,origin,{now=Date.now,absoluteMs=8*60*60*1000,idleMs=30*60*1000}={}){
  const sessions=new Map();let attempts=[],inFlight=0;
  const prune=t=>{for(const [id,s] of sessions)if(t>=s.expires||t-s.seen>=idleMs)sessions.delete(id);};
  function session(req){const t=now();prune(t);const found=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));if(found.length!==1)return null;const id=found[0].slice(cookieName.length+1),s=sessions.get(id);if(!s)return null;s.seen=t;return id;}
  const json=(status,body,headers={})=>({status,body,headers});
  async function login(req){
    if(req.headers.origin!==origin)return json(403,{error:'Origin denied.'});
    if(req.headers['content-type']!=='application/json'||!/^\d+$/.test(req.headers['content-length']??'')||Number(req.headers['content-length'])>2048)return json(400,{error:'Invalid login request.'});
    const t=now();attempts=attempts.filter(x=>t-x<60000);if(attempts.length>=10||inFlight>=2)return json(429,{error:'Too many login attempts. Try again in a minute.'},{'Retry-After':'60'});
    attempts.push(t);inFlight++;
    try{const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>2048)return json(400,{error:'Invalid login request.'});chunks.push(b);}if(size!==Number(req.headers['content-length']))return json(400,{error:'Invalid login request.'});
      let password;try{password=JSON.parse(Buffer.concat(chunks)).password;}catch{return json(400,{error:'Invalid login request.'});}
      if(typeof password!=='string'||password.length<1||password.length>256)return json(401,{error:'Invalid credentials.'});
      const actual=await hash(password,credential.salt);if(!timingSafeEqual(actual,credential.digest))return json(401,{error:'Invalid credentials.'});
      const current=now();prune(current);const old=session(req);if(old)sessions.delete(old);if(sessions.size>=32)sessions.delete(sessions.keys().next().value);
      const id=randomBytes(32).toString('hex');sessions.set(id,{expires:current+absoluteMs,seen:current});return json(200,{authenticated:true},{'Set-Cookie':cookie(id,Math.ceil(absoluteMs/1000))});
    }finally{inFlight--;}
  }
  async function route(req,path){
    if(path==='/api/v1/auth/login'&&req.method==='POST')return login(req);
    if(path==='/api/v1/auth/logout'&&req.method==='POST'){
      if(req.headers.origin!==origin)return json(403,{error:'Origin denied.'});const id=session(req);if(id)sessions.delete(id);return json(200,{authenticated:false},{'Set-Cookie':invalidCookie});
    }
    if(path==='/api/v1/auth/session'&&['GET','HEAD'].includes(req.method))return json(200,{enabled:true,authenticated:!!session(req)});
    return null;
  }
  return {route,authenticated:req=>!!session(req)};
}
