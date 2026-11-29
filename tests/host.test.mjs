import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { readConfig } from '../apps/server/config.mjs';
import { createHost } from '../apps/server/host.mjs';

async function host(t) {
  const server = await createHost(readConfig({}));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); await once(server, 'close'); });
  return server.address().port;
}
test('configuration validates port, timezone and data directory; stays local-only', () => {
  assert.equal(readConfig({ RADIOLAB_HOST: '0.0.0.0' }).host, '127.0.0.1');
  assert.equal(readConfig({ RADIOLAB_PORT: '9876' }).port, 9876);
  for (const port of ['0', '65536', '1.5', 'abc', '']) assert.throws(() => readConfig({ RADIOLAB_PORT: port }));
  assert.throws(() => readConfig({ RADIOLAB_TIMEZONE: 'Not/AZone' }));
  assert.throws(() => readConfig({ RADIOLAB_DATA_DIR: 'relative' }));
});
test('host serves real health state and omits local paths and credentials', async t => {
  const port = await host(t);
  const r = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.status, 'ready');
  assert.equal(body.engine, 'not-installed');
  assert.equal(body.timezone, 'Africa/Johannesburg');
  assert.ok(Number.isFinite(Date.parse(body.startedAt)));
  assert.deepEqual(Object.keys(body).sort(), ['engine','service','startedAt','status','timezone']);
});
test('host serves startup screen and scripts with security headers', async t => {
  const port = await host(t);
  const url = `http://127.0.0.1:${port}`;
  const r = await fetch(url);
  assert.match(await r.text(), /Station workspace/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(url + '/styles.css')).status, 200);
  assert.equal((await fetch(url + '/app.mjs')).status, 200);
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});
test('host rejects writes, unknown paths, and untrusted Host headers', async t => {
  const port = await host(t);
  const url = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(url + '/api/v1/health', { method: 'POST' })).status, 405);
  assert.equal((await fetch(url + '/package.json')).status, 404);
  const status = await new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path: '/', headers: { Host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(status, 403);
});
