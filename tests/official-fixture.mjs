import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { simulatedDrive } from './drive-fixture.mjs';
import { createGateway } from '../worker/index.js';

export const workerUrl = 'https://ithaca-test.example.workers.dev';
export const pairingCode = Buffer.alloc(32, 23).toString('base64url');
export const root = 'synthetic-official-root';
export const mark = (kind, trip, extra = {}) => ({ ithaca: 'ithaca-next-1', archive: root, kind, trip, ...extra });
export const folderMime = 'application/vnd.google-apps.folder';

export function simulatedOfficialDrive(appOrigin = 'https://example.invalid') {
  const drive = simulatedDrive();
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../worker/migrations/0001_invites.sql', import.meta.url), 'utf8'));
  const invitations = { prepare(sql) {
    const statement = db.prepare(sql);
    return { all: () => ({ results: statement.all() }), bind(...args) { return { first: () => statement.get(...args), run: () => statement.run(...args) }; } };
  } };
  const env = { APP_ORIGIN: appOrigin, ITHACA_PAIRING_HASH: createHash('sha256').update(pairingCode).digest('hex'),
    ITHACA_DEVICE_KEY: '34'.repeat(32), GOOGLE_CLIENT_SECRET: 'simulated-server-secret', GOOGLE_REFRESH_TOKEN: 'simulated-refresh',
    GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com', GOOGLE_ACCOUNT_ID: 'viaggi', GOOGLE_ARCHIVE_ID: root, INVITATIONS: invitations };
  const gateway = createGateway(env, drive.fetch);
  drive.seed({ id: root, name: 'ITHACA', mimeType: folderMime, appProperties: { ithaca: 'ithaca-next-1', kind: 'archive' } });
  return {
    drive, env,
    request(path, init = {}) {
      const { headers, ...other } = init;
      return gateway(new Request(workerUrl + path, { ...other, headers: { Origin: appOrigin, ...Object.fromEntries(new Headers(headers)) } }));
    },
    async install(context) {
      await context.route(workerUrl + '/**', async route => {
        const request = route.request();
        const res = await gateway(new Request(request.url(), { method: request.method(), headers: await request.allHeaders(),
          body: ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ? undefined : request.postDataBuffer() }));
        await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
    }
  };
}
