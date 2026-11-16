import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { DEFAULT_DB_PATH, DEFAULT_PORT } from '../shared/types';
import { createApp } from './app';

export { createApp, defaultSize, EventBus, DEFAULT_WEB_DIST } from './app';
export type { AppOptions, AdashApp } from './app';

function isMain(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export function start() {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const dbPath = process.env.ADASH_DB || DEFAULT_DB_PATH;
  const token = process.env.ADASH_TOKEN || undefined;
  // HOST unset = all interfaces (needed for Docker / phone on the LAN); HOST=127.0.0.1 = this machine only.
  const hostname = process.env.HOST || undefined;
  // Voice is on only with ADASH_VOICE_URL; ADASH_HTTPS_URL is reported either way (the mic needs https).
  const voice = {
    url: process.env.ADASH_VOICE_URL || undefined,
    key: process.env.ADASH_VOICE_KEY || undefined,
    httpsUrl: process.env.ADASH_HTTPS_URL || undefined,
  };
  const adash = createApp({ dbPath, token, voice });
  const server = serve({ fetch: adash.app.fetch, port, hostname }, (info) => {
    console.log(
      `[adash] listening on http://localhost:${info.port}  db=${dbPath}  auth=${token ? 'on' : 'off'}  voice=${voice.url ? 'on' : 'off'}`,
    );
  });
  const shutdown = () => {
    server.close();
    adash.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return { server, adash };
}

if (isMain()) start();
