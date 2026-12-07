import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';
import { simulatedDrive } from './drive-fixture.mjs';

const wait = { timeout: 12_000 };

test('Drive · scadenza, riconnessione e risposta tardiva della sessione precedente', { timeout: 40_000 }, async () => {
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge' });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const drive = simulatedDrive();
    await drive.install(context);
    await context.route(server.url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(server.url);
    await page.evaluate(async () => {
      const { openDatabase, createRepository } = await import('./src/db.js');
      const { createSyncEngine } = await import('./src/sync/engine.js');
      const { createDriveClient } = await import('./src/sync/drive-client.js');
      const { driveReconnect } = await import('./src/views/drive.js');
      const repo = createRepository(await openDatabase());
      const state = { grants: 0 };
      const engine = createSyncEngine(repo, {
        authorize: async () => {
          state.grants++;
          return { token: 'synthetic-primary', expires: Date.now() + 60_000 };
        },
        client: (token, options) => createDriveClient(token, { ...options, transport: (url, request) => {
          if (state.holdMedia && url.searchParams.get('alt') === 'media') {
            return new Promise(resolve => {
              state.rejectOld = () => resolve(Response.json({ error: { errors: [{ reason: 'authError' }] } }, { status: 401 }));
            });
          }
          return fetch(url, request);
        } })
      });
      await engine.start();
      if (!await engine.connect()) throw new Error(engine.current.error);
      await engine.preview(null);
      await engine.bind();
      const trip = await repo.createTrip({ name: 'Viaggio sintetico' });
      const add = name => repo.addFiles(trip.id, null, [{ name, mime: 'text/plain', blob: new Blob([name], { type: 'text/plain' }) }]);
      await add('Prima.txt');
      document.body.append(driveReconnect({ sync: engine, cleanup() {} }));
      window.checkDrive = { repo, engine, state, add };
    });
    await page.waitForFunction(() => Object.values(window.checkDrive.engine.current.fileStates).some(file => file.confirmed), null, wait);
    await page.evaluate(async () => {
      const { repo, engine, state } = window.checkDrive;
      const [file] = (await repo.snapshot()).files;
      await repo.sync.evict(file.id);
      state.holdMedia = true;
      state.oldRequest = engine.download(file.id).catch(() => undefined);
    });
    await page.waitForFunction(() => Boolean(window.checkDrive.state.rejectOld), null, wait);
    const later = await page.evaluate(() => Date.now() + 61_000);
    await page.clock.setSystemTime(later);
    await page.evaluate(async () => {
      window.dispatchEvent(new Event('focus'));
      await window.checkDrive.add('In-attesa.txt');
    });
    await page.waitForFunction(() => !window.checkDrive.engine.current.authorized, null, wait);
    await page.getByRole('button', { name: 'Ricollega Google Drive' }).waitFor(wait);
    assert.equal(drive.files().filter(file => file.appProperties.kind === 'asset').length, 1);
    await page.evaluate(async () => {
      const { engine, state } = window.checkDrive;
      state.holdMedia = false;
      await engine.retry();
      if (!await engine.connect()) throw new Error(engine.current.error);
      state.rejectOld();
      await state.oldRequest;
      if (!engine.current.authorized) throw new Error('Il 401 della sessione precedente ha invalidato il nuovo token.');
    });
    await page.waitForFunction(() => {
      const { current } = window.checkDrive.engine;
      return current.authorized && !current.queue.length && Object.keys(current.fileStates).length === 2;
    }, null, wait);
    await page.getByRole('button', { name: 'Ricollega Google Drive' }).waitFor({ ...wait, state: 'hidden' });
    assert.equal(await page.evaluate(() => window.checkDrive.engine.connect()), true);
    await page.evaluate(() => window.checkDrive.add('Successivo.txt'));
    await page.waitForFunction(() => {
      const { current } = window.checkDrive.engine;
      return current.authorized && !current.queue.length && Object.keys(current.fileStates).length === 3;
    }, null, wait);
    assert.deepEqual(drive.files().filter(file => file.appProperties.kind === 'asset').map(file => file.name).sort(),
      ['In-attesa.txt', 'Prima.txt', 'Successivo.txt']);
    assert.equal(await page.evaluate(() => window.checkDrive.state.grants), 2);

    drive.revoke(true);
    await page.evaluate(() => window.checkDrive.add('Dopo-401.txt'));
    await page.waitForFunction(() => {
      const { current } = window.checkDrive.engine;
      return current.reconnectRequired && current.diagnostic.includes('HTTP 401');
    }, null, wait);
    await page.getByRole('button', { name: 'Ricollega Google Drive' }).waitFor(wait);
    drive.revoke(false);
    assert.equal(await page.evaluate(() => window.checkDrive.engine.connect()), true);
    await page.waitForFunction(() => {
      const { current } = window.checkDrive.engine;
      return current.authorized && !current.queue.length && Object.keys(current.fileStates).length === 4;
    }, null, wait);
    assert.ok(drive.files().some(file => file.appProperties.kind === 'asset' && file.name === 'Dopo-401.txt'));

    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(server.url + '?header');
    const header = page.locator('#header');
    const reconnect = header.getByRole('button', { name: 'Ricollega Google Drive' });
    await reconnect.waitFor(wait);
    assert.equal(await reconnect.locator('.drive-reconnect-label').isVisible(), true);
    assert.equal(await header.getByRole('link', { name: 'Impostazioni' }).isVisible(), true);
    await page.setViewportSize({ width: 390, height: 800 });
    assert.equal(await reconnect.locator('.drive-reconnect-label').isVisible(), false);
    assert.equal(await reconnect.isVisible(), true);
    await page.waitForFunction(() => window.google?.accounts?.oauth2 && document.documentElement.dataset.ithacaSyncStartup === 'ready', null, wait);
    await reconnect.click();
    await reconnect.waitFor({ ...wait, state: 'hidden' });
    assert.equal(await page.evaluate(() => window.syntheticLoginHint), 'viaggi@example.invalid');
  } finally { await browser?.close(); await server.close(); }
});
