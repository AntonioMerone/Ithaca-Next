import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';
import { stageStatic } from './release-static.mjs';

const scratch = await mkdtemp(join(tmpdir(), 'ithaca-next-https-'));
const keyPath = join(scratch, 'key.pem');
const certPath = join(scratch, 'cert.pem');
let server;
let browser;
try {
  const openssl = process.env.ITHACA_OPENSSL || 'openssl';
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyPath, '-out', certPath], { stdio: 'pipe' });
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
  const pin = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const { directory, count } = await stageStatic();
  assert.equal((await readFile(join(directory, '.nojekyll'), 'utf8')).trim(), '');
  const mount = '/Ithaca-Next/';
  server = await serve({ directory, mount, tls: { key, cert } });
  assert.equal(new URL(server.url).pathname, mount);
  browser = await chromium.launch({ channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge',
    args: ['--ignore-certificate-errors-spki-list=' + pin] });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(server.url);
  await page.getByRole('heading', { name: 'I miei viaggi', exact: true }).waitFor();
  await page.waitForFunction(() => Boolean(isSecureContext && navigator.serviceWorker.controller), null, { timeout: 15_000 });
  const checks = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const { version } = await import('./src/preferences.js');
    const { config } = await import('./src/sync/config.js');
    const failurePaths = ['vendor/noble-hashes-2.2.0/_md.js', 'vendor/noble-hashes-2.2.0/_u64.js'];
    const paths = ['manifest.webmanifest', 'vendor/noble-hashes-2.2.0/sha2.js', ...failurePaths, 'Ithaca-Next.rar', 'node_modules/playwright-core/package.json',
      'tests/browser.mjs', 'ithaca-backup-personale.json', '.git/config', 'vendor/temporaneo.tmp'];
    const statuses = await Promise.all(paths.map(async path => {
      const response = await fetch(path);
      return [response.status, response.headers.get('content-type')];
    }));
    const cached = (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(resource => resource.url)))).flat();
    const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
    return { scope: reg.scope, statuses, version, oauthOrigin: config.origin, policy, cached, failurePaths };
  });
  assert.equal(checks.scope, server.url);
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(checks.version, version);
  assert.equal(checks.oauthOrigin, 'https://antoniomerone.github.io');
  assert.doesNotMatch(checks.policy, /workers\.dev/);
  assert.ok(checks.cached.every(url => url.startsWith(checks.scope)));
  assert.deepEqual(checks.statuses.map(([status]) => status), [200, 200, 200, 200, 404, 404, 404, 404, 404, 404]);
  assert.match(checks.statuses[0][1], /^application\/manifest\+json/);
  for (const [, mime] of checks.statuses.slice(1, 4)) assert.match(mime, /^text\/javascript/);
  for (const path of checks.failurePaths) assert.ok(checks.cached.includes(new URL(path, server.url).href));
  for (const path of ['.env', '.dev.vars', 'worker/index.js', 'worker/.dev.vars', 'src/sync/official.js']) {
    assert.equal(await page.evaluate(async path => (await fetch(path)).status, path), 404);
  }
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading', { name: 'I miei viaggi', exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => {
    const { fingerprint, fingerprintHex } = await import('./src/zip-write.js');
    return fingerprintHex(fingerprint().update(new TextEncoder().encode('abc')));
  }), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  await page.getByRole('link', { name: 'Importa un backup', exact: true }).click();
  await page.getByRole('heading', { name: 'Backup e ripristino', exact: true }).waitFor();
  await page.evaluate(() => { location.hash = '/settings/drive'; });
  await page.getByRole('heading', { name: 'Google Drive e sincronizzazione', exact: true }).waitFor();
  const connect = page.getByRole('button', { name: 'Collega Google Drive', exact: true });
  await connect.waitFor();
  assert.equal(await connect.isDisabled(), true);
  console.log('Distribuzione HTTPS locale verificata su ' + mount + ' (' + count + ' file): .nojekyll, moduli SHA-256, scope PWA, esclusioni e avvio offline.');
} finally {
  await browser?.close();
  await server?.close();
  for (const path of [keyPath, certPath]) await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await rmdir(scratch);
}
