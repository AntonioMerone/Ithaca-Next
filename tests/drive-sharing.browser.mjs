import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';
import { simulatedDrive } from './drive-fixture.mjs';

const wait = { timeout: 12_000 };
const button = (view, name) => view.getByRole('button', { name, exact: true });

async function eventually(check, message) {
  const until = Date.now() + wait.timeout;
  while (Date.now() < until) {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  assert.fail(message);
}

async function inspect(page, tripId, prefix) {
  return page.evaluate(async ({ tripId, prefix }) => {
    const { openDatabase, createRepository } = await import('./src/db.js');
    const db = await openDatabase();
    try {
      const repo = createRepository(db);
      const records = await repo.snapshot();
      const item = records.items.find(row => row.tripId === tripId && row.title === prefix + ' · tappa e spesa');
      const file = records.files.find(row => row.tripId === tripId && row.name === prefix + '.txt');
      return {
        count: records.trips.filter(trip => trip.id === tripId).length,
        guests: (await repo.sync.guests()).length,
        root: (await repo.sync.binding())?.root,
        queued: (await repo.sync.queued(tripId)).length,
        note: records.notes.some(row => row.tripId === tripId && row.text === prefix + ' · nota'),
        itinerary: item?.itinerary === true, expense: item?.cost?.amount,
        contents: file ? await (await repo.getBlob(file.id))?.text() : null
      };
    } finally { db.close(); }
  }, { tripId, prefix });
}

async function edit(page, tripId, prefix) {
  await page.evaluate(async ({ tripId, prefix }) => {
    const { openDatabase, createRepository } = await import('./src/db.js');
    const { newItem, record } = await import('./src/model.js');
    const db = await openDatabase();
    try {
      const repo = createRepository(db);
      const category = (await repo.snapshot()).categories.find(row => row.tripId === tripId && row.isGeneral);
      await repo.saveNote(record({ tripId, text: prefix + ' · nota' }), true);
      await repo.saveItem(newItem(tripId, category.id, { title: prefix + ' · tappa e spesa', itinerary: true,
        cost: { amount: 1250, paid: 1250, currency: 'EUR' } }), { creating: true });
      await repo.addFiles(tripId, null, [{ name: prefix + '.txt', mime: 'text/plain', blob: new Blob([prefix], { type: 'text/plain' }) }]);
    } finally { db.close(); }
    dispatchEvent(new Event('online'));
  }, { tripId, prefix });
  await eventually(async () => !(await inspect(page, tripId, prefix)).queued, 'La coda del dispositivo non si è svuotata.');
}

async function receive(page, tripId, prefix) {
  await page.evaluate(() => dispatchEvent(new Event('online')));
  const data = await eventually(async () => {
    const state = await inspect(page, tripId, prefix);
    return state.contents === prefix && state;
  }, 'Modifiche non ricevute su questo dispositivo.');
  assert.ok(data.note && data.itinerary);
  assert.equal(data.expense, 1250);
  assert.equal(data.count, 1);
}

test('Drive · intestazione, invito tra account e sincronizzazione diretta sullo stesso archivio', { timeout: 75_000 }, async () => {
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge' });
    const drive = simulatedDrive({ scoped: true });
    const root = 'archivio-sintetico';
    drive.seed({ id: root, name: 'ITHACA', mimeType: 'application/vnd.google-apps.folder',
      appProperties: { ithaca: 'ithaca-next-1', kind: 'archive' } });
    async function device(actor, width) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
      await drive.install(context);
      await context.addInitScript(actor => {
        window.syntheticAuth = actor;
        Object.defineProperty(navigator, 'share', { configurable: true, value: async data => { window.nativeShare = data; } });
      }, actor);
      return context.newPage();
    }
    const [owner, guest, second] = await Promise.all([device('primary', 1200), device('other', 390), device('primary', 390)]);
    await owner.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await owner.goto(server.url);
    await owner.getByRole('heading', { name: 'I miei viaggi' }).waitFor(wait);
    const trip = await owner.evaluate(async () => {
      const { openDatabase, createRepository } = await import('./src/db.js');
      const db = await openDatabase();
      try { return (await createRepository(db).createTrip({ name: 'Viaggio sintetico' })).id; }
      finally { db.close(); }
    });
    const tripUrl = server.url + '#/trip/' + trip;
    await owner.goto(tripUrl);
    await owner.reload();
    const share = button(owner.locator('#header'), 'Condividi viaggio');
    await share.waitFor(wait);
    assert.ok(await share.locator('.trip-share-label').isVisible());
    await share.click();
    await owner.getByRole('heading', { name: 'Google Drive e sincronizzazione' }).waitFor(wait);

    async function bind(page) {
      await button(page, 'Collega Google Drive').click();
      await button(page, 'Collega archivio').click();
    }
    await bind(owner);
    await eventually(async () => (await inspect(owner, trip)).root === root &&
      !(await inspect(owner, trip)).queued && drive.files().find(file => file.appProperties.kind === 'trip'), 'Viaggio non sincronizzato.');
    await second.goto(server.url + '#/settings/drive');
    await bind(second);
    await eventually(async () => (await inspect(second, trip)).count === 1, 'Il secondo dispositivo non ha importato il viaggio dall’archivio.');
    assert.equal((await inspect(second, trip)).root, root);
    assert.equal((await inspect(second, trip)).guests, 0);
    await edit(second, trip, 'Stesso account');
    await receive(owner, trip, 'Stesso account');

    await owner.goto(tripUrl);
    await owner.setViewportSize({ width: 390, height: 850 });
    await share.waitFor(wait);
    assert.equal(await share.locator('.trip-share-label').isVisible(), false);
    await share.click();
    const dialog = owner.getByRole('dialog', { name: 'Condividi viaggio', exact: true });
    await button(dialog, 'Genera link').click();
    await button(owner.getByRole('dialog', { name: 'Consentire la modifica tramite link?' }), 'Consenti modifica').click();
    await dialog.getByText(/permesso Editor per questo viaggio/).waitFor(wait);
    const invite = await dialog.getByLabel('Link di invito').inputValue();
    assert.match(new URL(invite).hash, /^#share=.+/);
    await button(dialog, 'Copia link').click();
    await eventually(async () => await owner.evaluate(() => navigator.clipboard.readText()) === invite, 'Link non copiato.');
    await button(dialog, 'Condividi link').click();
    assert.deepEqual(await owner.evaluate(() => window.nativeShare), { title: 'Viaggio sintetico', url: invite });
    await button(dialog, 'Chiudi').click();

    await guest.goto(invite);
    await button(guest, 'Collega Google Drive').click();
    await button(guest, 'Accetta viaggio').click();
    await guest.getByRole('heading', { name: 'Viaggio sintetico' }).waitFor(wait);
    await guest.goto(invite);
    await button(guest, 'Accetta viaggio').click();
    await guest.getByRole('heading', { name: 'Viaggio sintetico' }).waitFor(wait);
    const accepted = await inspect(guest, trip);
    assert.equal(accepted.count, 1);
    assert.equal(accepted.guests, 1);
    assert.equal(accepted.root, undefined);
    assert.equal(drive.files().filter(file => file.appProperties.kind === 'trip').length, 1);

    await edit(owner, trip, 'Proprietario');
    await receive(guest, trip, 'Proprietario');
    await edit(guest, trip, 'Ospite');
    await receive(owner, trip, 'Ospite');
    for (const prefix of ['Stesso account', 'Proprietario', 'Ospite']) {
      const remote = drive.files().find(file => file.name === prefix + '.txt');
      assert.equal(remote.sha256Checksum, createHash('sha256').update(prefix).digest('hex'));
    }

    await share.click();
    await button(dialog, 'Revoca accessi').click();
    await button(owner.getByRole('dialog', { name: 'Revocare gli accessi?' }), 'Revoca accessi').click();
    await button(dialog, 'Genera link').waitFor(wait);
    await guest.goto(invite);
    await button(guest, 'Accetta viaggio').click();
    await guest.getByRole('alert').getByText(/risorsa Drive è assente o non accessibile/).waitFor(wait);
    assert.equal((await inspect(guest, trip)).count, 1);
  } finally { await browser?.close(); await server.close(); }
});
