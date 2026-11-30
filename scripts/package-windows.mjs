import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
const sourceRoot=fileURLToPath(new URL('../',import.meta.url));
const required=['apps/server/main.mjs','apps/server/desktop-host.mjs','apps/server/desktop-session.mjs','apps/web/index.html','dist/automation-engine/src/index.js','packages/audio-engine/src/output-device.py','packaging/windows/Launch-RadioLab.ps1','packaging/windows/Install-RadioLab.ps1','packaging/windows/Uninstall-RadioLab.ps1','package.json'];
const files=async(root,paths)=>{for(const name of paths){if(!(await stat(join(root,name))).isFile())throw Error('Expected file: '+name);}};
function verifyRuntime(nodeDir,ffmpegDir){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('Build the Windows x64 package on a Windows x64 machine.');
  const version=execFileSync(join(nodeDir,'node.exe'),['-p','process.platform+":"+process.arch+":"+process.versions.node'],{encoding:'utf8',timeout:10000}).trim();
  if(!/^win32:x64:22\./.test(version))throw Error('Windows x64 Node 22 runtime required.');
  for(const tool of ['ffmpeg','ffprobe','ffplay'])execFileSync(join(ffmpegDir,'bin',tool+'.exe'),['-version'],{stdio:'ignore',timeout:10000,windowsHide:true});
  return version;
}
export async function packageWindows({source=sourceRoot,nodeDir,ffmpegDir,out,verify=verifyRuntime}){
  if(!nodeDir||!ffmpegDir||!out)throw Error('Specify node-dir, ffmpeg-dir and out.');
  source=resolve(source);nodeDir=resolve(nodeDir);ffmpegDir=resolve(ffmpegDir);out=resolve(out);
  for(const root of [source,nodeDir,ffmpegDir]){const r=relative(root,out);if(!r||!r.startsWith('..')&&!isAbsolute(r))throw Error('Output must be outside all input directories.');}
  await files(source,required);await files(nodeDir,['node.exe','LICENSE']);await files(ffmpegDir,['bin/ffmpeg.exe','bin/ffprobe.exe','bin/ffplay.exe','LICENSE']);
  const runtime=await verify(nodeDir,ffmpegDir);const pkg=JSON.parse(await readFile(join(source,'package.json'),'utf8'));
  try{await stat(out);throw Error('Output already exists. Choose a new directory.');}catch(e){if(e.code!=='ENOENT')throw e;}
  await mkdir(dirname(out),{recursive:true});const temp=await mkdtemp(join(dirname(out),'.radiolab-package-'));
  try{
    const payload=join(temp,'payload');await mkdir(payload);
    for(const dir of ['apps','packages','dist','docs'])await cp(join(source,dir),join(payload,dir),{recursive:true,filter:p=>!p.split(/[\\/]/).includes('node_modules')});
    await cp(join(source,'package.json'),join(payload,'package.json'));
    await mkdir(join(payload,'runtime','node'),{recursive:true});
    for(const name of ['node.exe','LICENSE'])await cp(join(nodeDir,name),join(payload,'runtime','node',name));
    await cp(ffmpegDir,join(payload,'runtime','ffmpeg'),{recursive:true});
    await cp(join(source,'packaging/windows/Launch-RadioLab.ps1'),join(payload,'Launch-RadioLab.ps1'));
    for(const name of ['Install-RadioLab.ps1','Uninstall-RadioLab.ps1'])await cp(join(source,'packaging/windows',name),join(temp,name));
    await writeFile(join(payload,'installation.json'),JSON.stringify({product:'RadioLab Pro',version:pkg.version,runtime},null,2)+'\n');
    await rename(temp,out);return {out,version:pkg.version,runtime};
  }finally{await rm(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const {values:v}=parseArgs({options:{'node-dir':{type:'string'},'ffmpeg-dir':{type:'string'},out:{type:'string'}}});console.log(await packageWindows({nodeDir:v['node-dir'],ffmpegDir:v['ffmpeg-dir'],out:v.out}));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
