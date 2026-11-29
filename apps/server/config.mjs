import { isAbsolute, resolve } from 'node:path';
import { homedir } from 'node:os';

export function readConfig(env = process.env) {
  const raw = env.RADIOLAB_PORT ?? '8765';
  if (!/^\d+$/.test(raw) || Number(raw) > 65535 || Number(raw) < 1) {
    throw new Error('RADIOLAB_PORT must be an integer from 1 to 65535');
  }
  const timezone = env.RADIOLAB_TIMEZONE ?? 'Africa/Johannesburg';
  new Intl.DateTimeFormat('en', { timeZone: timezone });
  const base = process.platform === 'win32' && env.LOCALAPPDATA ? env.LOCALAPPDATA : homedir();
  const dataDir = env.RADIOLAB_DATA_DIR ?? resolve(base, 'RadioLabPro');
  if (!isAbsolute(dataDir)) throw new Error('RADIOLAB_DATA_DIR must be an absolute path');
  return Object.freeze({ host: '127.0.0.1', port: Number(raw), timezone, dataDir });
}
