import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';
import { simulatedDrive } from './drive-fixture.mjs';

const hello = [0, 7, 128, 255];
const chunk = 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest('hex');
const pause = { timeout: 20_000 };

test('Drive · invii indipendenti, conferma integrale e ripresa dopo nuova autorizzazione', { timeout: 80_000 }, async () => {
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge' });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const drive = simulatedDrive({ scoped: true, overrideResume: true });
    await drive.install(context);
    await context.route(server.url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    async function open() {
      const page = await context.newPage();
      await page.goto(server.url);
      await page.evaluate(async () => {
        const { openDatabase, createRepository } = await import('./src/db.js');
        const { createSyncEngine } = await import('./src/sync/engine.js');
        const { prepareFiles } = await import('./src/files.js');
        const db = await openDatabase();
        const repo = createRepository(db);
        const engine = createSyncEngine(repo, {
          authorize: async () => ({ token: 'synthetic-' + window.actor, expires: Date.now() + 60_000 })
        });
        window.actor = 'primary';
        window.testDrive = { db, repo, engine, async add(trip, files) {
          await repo.addFiles(trip, null, await prepareFiles(files.map(({ name, mime, bytes, size }) =>
            new File([bytes ? Uint8Array.from(bytes) : new Uint8Array(size)], name, { type: mime })), { hash: false }));
        } };
        await engine.start();
      });
      return page;
    }

    let page = await open();
    const trip = await page.evaluate(async () => {
      const { engine, repo } = window.testDrive;
      assertConnected(await engine.connect());
      await engine.preview(null);
      await engine.bind();
      return (await repo.createTrip({ name: 'Viaggio sintetico' })).id;
      function assertConnected(result) { if (!result) throw new Error(engine.current.error); }
    });

    drive.failUpload('Bloccato.pdf', { status: 403, reason: 'insufficientPermissions' });
    drive.loseResponse('asset');
    await page.evaluate(async ({ trip, hello }) => {
      const { add, repo } = window.testDrive;
      await Promise.all([
        add(trip, [{ name: 'Bloccato.pdf', mime: 'application/pdf', bytes: hello },
          { name: 'Valido.pdf', mime: 'application/pdf', bytes: hello }]),
        add(trip, [{ name: 'senza-estensione', bytes: hello }, { name: 'vuoto.csv', mime: 'text/csv', size: 0 }])
      ]);
      window.testFileIds = Object.fromEntries((await repo.snapshot()).files.map(file => [file.name, file.id]));
    }, { trip, hello });
    await page.waitForFunction(() => {
      const { engine } = window.testDrive;
      const files = window.testFileIds;
      return ['Valido.pdf', 'senza-estensione', 'vuoto.csv'].every(name => engine.current.fileStates[files[name]]?.confirmed) &&
        engine.current.fileStates[files['Bloccato.pdf']]?.failed;
    }, null, pause);
    const documentFolder = drive.files().find(file => file.appProperties.kind === 'documents');
    const assets = () => drive.files().filter(file => file.appProperties.kind === 'asset');
    assert.deepEqual(assets().map(file => file.name).sort(), ['Valido.pdf', 'senza-estensione', 'vuoto.csv']);
    assert.ok(assets().every(file => file.parents[0] === documentFolder.id));
    assert.equal(assets().find(file => file.name === 'senza-estensione').mimeType, 'application/octet-stream');
    assert.equal(assets().find(file => file.name === 'Valido.pdf').sha256Checksum, digest(Buffer.from(hello)));
    assert.equal(assets().find(file => file.name === 'vuoto.csv').sha256Checksum, digest(Buffer.alloc(0)));

    drive.failUpload('grande.bin', { status: 401, reason: 'authError', offset: chunk });
    await page.evaluate(({ trip, chunk }) => window.testDrive.add(trip, [{ name: 'grande.bin', size: chunk * 2 + 5 }]), { trip, chunk });
    await page.waitForFunction(() => {
      const { current } = window.testDrive.engine;
      return current.reconnectRequired && current.diagnostic.includes('grande.bin');
    }, null, pause);
    assert.equal(assets().length, 3);
    assert.deepEqual(drive.chunks().filter(entry => entry.name === 'grande.bin').map(entry => entry.offset), [0]);
    assert.equal(await page.evaluate(async trip => (await window.testDrive.repo.sync.queued(trip)).length, trip), 2);

    await page.close();
    drive.failUpload('Bloccato.pdf');
    drive.failUpload('grande.bin');
    page = await open();
    await page.evaluate(async () => {
      window.actor = 'other';
      const { engine } = window.testDrive;
      if (!await engine.connect({ switchAccount: true })) throw new Error(engine.current.error);
      await engine.preview(null);
      await engine.bind();
    });
    assert.equal(assets().length, 3);
    assert.equal(await page.evaluate(async () => (await window.testDrive.repo.sync.queued()).length), 0);
    drive.failUpload('grande.bin', { offset: chunk, delay: 2300 });
    await page.evaluate(async trip => {
      const { db, repo, engine } = window.testDrive;
      const failed = (await repo.sync.queued(trip)).find(item => item.failures?.length);
      // Make the failed file eligible while the resumed large upload is still running.
      await new Promise((resolve, reject) => {
        const tx = db.transaction('syncQueue', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore('syncQueue').put({ ...failed, retryAt: Date.now() + 1800 });
      });
      window.actor = 'primary';
      if (!await engine.connect({ switchAccount: true })) throw new Error(engine.current.error);
    }, trip);
    await page.waitForFunction(trip => {
      const { current } = window.testDrive.engine;
      const files = Object.values(current.fileStates);
      return current.authorized && !current.queue.some(item => item.tripId === trip) && files.length === 5 &&
        files.every(file => file.confirmed && !file.pending);
    }, trip, pause).catch(async error => {
      const state = await page.evaluate(() => {
        const { current } = window.testDrive.engine;
        return { authorized: current.authorized, step: current.step, diagnostic: current.diagnostic,
          files: Object.values(current.fileStates), queue: current.queue.map(({ failures, retryAt, notBefore }) => ({
            failures, retryIn: retryAt && retryAt - Date.now(), limitIn: notBefore && notBefore - Date.now()
          })) };
      });
      throw new Error(JSON.stringify(state), { cause: error });
    });
    assert.equal(assets().length, 5);
    assert.deepEqual(assets().slice(-2).map(file => file.name), ['grande.bin', 'Bloccato.pdf']);
    assert.ok(assets().every(file => file.parents[0] === documentFolder.id));
    assert.equal(assets().find(file => file.name === 'grande.bin').sha256Checksum, digest(Buffer.alloc(chunk * 2 + 5)));
    assert.deepEqual(drive.chunks().filter(entry => entry.name === 'grande.bin').map(entry => entry.offset), [0, chunk, chunk * 2]);
    assert.equal(drive.files().filter(file => file.appProperties.kind === 'operation' && file.appProperties.trip === trip).length, 6);
  } finally { await browser?.close(); await server.close(); }
});
