import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const errors = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'coverage', '.git'].includes(entry.name)) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) { await walk(file); continue; }
    if (!/\.(mjs|ts|json|html|css)$/.test(file)) continue;
    const text = await readFile(file, 'utf8');
    if (!text.endsWith('\n')) errors.push(`${file}: missing final newline`);
    if (/[\t ]+\r?$/m.test(text)) errors.push(`${file}: trailing whitespace`);
    if (file.endsWith('.json')) { try { JSON.parse(text); } catch { errors.push(`${file}: invalid JSON`); } }
    if (file.endsWith('.mjs')) {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      if (result.status !== 0) errors.push(`${file}: ${result.stderr || 'syntax check failed'}`);
    }
  }
}
for (const dir of ['apps', 'packages', 'scripts', 'tests']) await walk(dir);
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log('Source hygiene and JavaScript syntax checks passed.');
