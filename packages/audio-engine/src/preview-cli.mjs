import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { writePreview } from './preview.mjs';
try {
  const [manifest,output,...rest]=process.argv.slice(2);
  if(!manifest||!output||rest.length)throw Error('Usage: npm run audio-preview -- manifest.json output.wav');
  const path=resolve(manifest),spec=JSON.parse(await readFile(path,'utf8'));
  if(!Array.isArray(spec.clips))throw Error('Manifest must contain a clips array');
  const clips=spec.clips.map(clip=>({kind:clip.kind,path:resolve(dirname(path),clip.path)}));
  console.log(JSON.stringify(await writePreview(clips,resolve(output),{transitions:spec.transitions}),null,2));
} catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
