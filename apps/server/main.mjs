import { mkdir } from 'node:fs/promises';
import { readConfig } from './config.mjs';
import { createHost } from './host.mjs';

try {
  const config = readConfig();
  await mkdir(config.dataDir, { recursive: true });
  const server = await createHost(config);
  server.on('error', error => {
    console.error('RadioLab Pro host failed:', error.message);
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => console.log(`RadioLab Pro: http://${config.host}:${config.port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(error => { if (error) process.exitCode = 1; });
      server.closeIdleConnections();
    });
  }
} catch (error) {
  console.error('RadioLab Pro startup failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
