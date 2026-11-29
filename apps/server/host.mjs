import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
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
  return createServer((req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    // Host validation prevents browser-based DNS rebinding against the local service.
    const allowedHost = `127.0.0.1:${res.socket.localPort}`;
    if (req.headers.host !== allowedHost) return send(403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD' });
    if (req.url === '/api/v1/health') {
      return send(200, 'application/json; charset=utf-8', JSON.stringify({ status: 'ready', service: 'radiolab-pro', startedAt, timezone: config.timezone, engine: 'not-installed' }));
    }
    if (req.url === '/api/v1/station/status' && station) {
      try { return send(200, 'application/json; charset=utf-8', JSON.stringify(station.status())); }
      catch { return send(503, 'application/json; charset=utf-8', JSON.stringify({storage:'unavailable'})); }
    }
    const asset = assets.get(req.url);
    if (!asset) return send(404, 'text/plain', 'Not found');
    return send(200, asset.type, asset.body);
  });
}
