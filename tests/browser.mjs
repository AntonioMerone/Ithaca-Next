import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, open, mkdtemp, unlink, rmdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';
import { demo, samplePdf, samplePng } from './fixtures.mjs';
import { addDays, today } from '../src/dates.js';

let server;
let browser;
let buildTag = '';
const screens = new URL('../screenshots/', import.meta.url);
const digest = value => createHash('sha256').update(value).digest('hex');
async function digestFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
const pdf = { name: 'Conferma da verificare.pdf', mimeType: 'application/pdf', buffer: Buffer.from(samplePdf(0, 2)) };
const png = { name: 'Foto originale.png', mimeType: 'image/png', buffer: Buffer.from(samplePng()) };
const waitOptions = { timeout: 12_000 };

before(async () => {
  server = await serve({ build: () => buildTag });
  browser = await chromium.launch({ channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge' });
  await mkdir(screens, { recursive: true });
});
after(async () => { await browser?.close(); await server?.close(); });

async function setup(width, height = 900, persistent = false) {
  const options = { viewport: { width, height }, locale: 'it-IT', timezoneId: 'Europe/Rome', acceptDownloads: true };
  const context = persistent ? await chromium.launchPersistentContext('', { ...options, channel: process.env.ITHACA_BROWSER_CHANNEL || 'msedge' }) :
    await browser.newContext(options);
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', consoleMessage => {
    if (consoleMessage.type() === 'error' && !consoleMessage.text().startsWith('Failed to load resource')) errors.push(consoleMessage.text());
  });
  return { context, page, errors };
}
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor(waitOptions);
const link = (page, name) => page.getByRole('link', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const tab = (page, name) => link(page.getByRole('navigation', { name: 'Navigazione viaggio' }), name);
const main = page => page.getByRole('main');
const byText = (page, text) => page.getByText(text, { exact: true });
const screenshot = async (page, name) => {
  await page.mouse.move(0, 0);
  const original = page.viewportSize();
  const height = await page.evaluate(() => {
    document.getElementById('toast').classList.remove('visible');
    window.scrollTo(0, 0);
    return document.querySelector('.tabs') ? document.documentElement.scrollHeight : 0;
  });
  if (height > original.height) await page.setViewportSize({ width: original.width, height });
  try { await page.screenshot({ path: fileURLToPath(new URL(name, screens)), fullPage: true, animations: 'disabled' }); }
  finally { if (height > original.height) await page.setViewportSize(original); }
};

async function noOverflow(page) {
  const result = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth
  }));
  assert.ok(result.content <= result.viewport + 1, 'Overflow orizzontale: ' + JSON.stringify(result) + ' a ' + page.url());
}

async function addTrip(page, name, start, end) {
  await link(page, 'Nuovo viaggio').click();
  await heading(page, 'Un nuovo viaggio');
  assert.equal(await button(page, 'Crea viaggio').isDisabled(), true);
  await page.getByLabel('Nome del viaggio').fill(name);
  if (start) await page.getByLabel('Partenza', { exact: true }).fill(start);
  if (end) await page.getByLabel('Ritorno', { exact: true }).fill(end);
  await button(page, 'Crea viaggio').click();
  await heading(page, name);
  return page.url().split('#')[1];
}

for (const width of [320, 375, 390, 430, 768, 1280]) {
  test('Viewport ' + width + ' px · Creazione, Note, ricerca, indietro e testo lungo', { timeout: 33_000 }, async () => {
    const { context, page, errors } = await setup(width);
    try {
      await page.goto(server.url);
      await heading(page, 'I miei viaggi');
      assert.equal(await page.getByRole('navigation', { name: 'Navigazione viaggio' }).count(), 0);
      if (width === 390) await screenshot(page, '00-stato-vuoto-mobile.png');
      const name = 'Parigi ' + 'ViaggioStraordinariamenteLungo'.repeat(4);
      const path = await addTrip(page, name, null, '2027-10-24');
      assert.equal(await page.getByRole('navigation', { name: 'Navigazione viaggio' }).count(), 0);
      await noOverflow(page);
      await main(page).getByRole('link', { name: 'Note', exact: true }).click();
      await heading(page, 'Note');
      assert.equal(await tab(page, 'Note').getAttribute('aria-current'), 'page');
      await page.getByRole('link', { name: /Generale/ }).click();
      await heading(page, 'Generale');
      assert.equal(await page.getByRole('navigation', { name: 'Navigazione viaggio' }).count(), 0);
      const quick = page.getByRole('textbox', { name: 'Titolo dell’informazione' });
      await quick.fill('Sensō-ji e dintorni');
      await quick.press('Enter');
      await byText(page, 'Sensō-ji e dintorni').waitFor();
      assert.equal(await quick.evaluate(el => el === document.activeElement), true);
      const long = 'Documento ' + 'SenzaSpaziPerControllareIlLayout'.repeat(6);
      await quick.fill(long);
      await quick.press('Enter');
      await byText(page, long).waitFor();
      await noOverflow(page);
      await link(page, 'Cerca nel viaggio').click();
      await heading(page, 'Cerca nel viaggio');
      await page.getByRole('searchbox', { name: 'Cerca nel viaggio' }).fill('sensoji');
      await page.getByRole('link', { name: /Sensō-ji e dintorni/ }).click();
      await heading(page, 'Sensō-ji e dintorni');
      await button(page, 'Indietro a Cerca nel viaggio').click();
      await heading(page, 'Cerca nel viaggio');
      assert.equal(await page.getByRole('searchbox').inputValue(), 'sensoji');
      await page.goBack();
      await heading(page, 'Generale');
      await page.goto(server.url + '#' + path + '/expenses');
      await heading(page, 'Spese');
      await noOverflow(page);
      await page.goto(server.url + '#/');
      await heading(page, 'I miei viaggi');
      await noOverflow(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

async function seed(page, fixtures) {
  const serial = [...fixtures.blobs].map(([id, blob]) => [id, blob.type, blob]);
  const blobs = await Promise.all(serial.map(async ([id, type, blob]) => [id, type, Array.from(new Uint8Array(await blob.arrayBuffer()))]));
  await page.evaluate(async ({ records, blobs }) => {
    const { openDatabase, createRepository } = await import('./src/db.js');
    const db = await openDatabase();
    try {
      await createRepository(db).importRecords(records, new Map(blobs.map(([id, type, bytes]) => [id, new Blob([new Uint8Array(bytes)], { type })])));
    } finally { db.close(); }
  }, { records: fixtures.records, blobs });
}

async function repositoryState(page) {
  return page.evaluate(async () => {
    const { openDatabase, createRepository } = await import('./src/db.js');
    const db = await openDatabase();
    try {
      const snapshot = await createRepository(db).snapshot(true);
      return { ...snapshot, blobs: snapshot.blobs.map(x => ({ id: x.id, size: x.blob.size })) };
    } finally { db.close(); }
  });
}

test('Edge · Proiezioni, sei schermate demo, PDF offline, download e ripristino ZIP', { timeout: 100_000 }, async () => {
  const { context, page, errors } = await setup(1280, 960);
  try {
    const year = today();
    const fixture = demo(year);
    const path = '/trip/' + fixture.trip.id;
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    await seed(page, fixture);
    await page.reload();
    await heading(page, 'I miei viaggi');
    await link(page, 'Apri Giappone').waitFor();
    await byText(page, 'Viaggio in corso').waitFor();
    await byText(page, 'Prossimo viaggio').waitFor();
    await screenshot(page, '01-homepage-desktop.png');
    await link(page, 'Apri Giappone').click();
    await heading(page, 'Giappone');
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
    await screenshot(page, '02-riepilogo-mobile.png');
    await link(main(page), 'Note').click();
    await heading(page, 'Note');
    await screenshot(page, '03-note-mobile.png');
    await tab(page, 'Itinerario').click();
    await heading(page, 'Itinerario');
    await page.getByLabel('Vai a una giornata').fill(fixture.date(20));
    await byText(page, 'Tempio Sensō-ji').waitFor();
    await byText(page, 'Notte 2 di 5').waitFor();
    await noOverflow(page);
    await screenshot(page, '04-itinerario-mobile.png');
    await link(page, 'Panoramica').click();
    await heading(page, 'Panoramica');
    assert.equal(await main(page).getByRole('link').count(), 13);
    await page.goBack();
    await byText(page, 'Tempio Sensō-ji').waitFor();
    await tab(page, 'Spese').click();
    await heading(page, 'Spese');
    await page.getByText(/2\.350,00/).waitFor();
    await button(page, 'JPY').click();
    await page.getByText(/15\.500/).waitFor();
    await button(page, 'EUR').click();
    await noOverflow(page);
    await screenshot(page, '05-spese-mobile.png');
    await tab(page, 'Documenti').click();
    await heading(page, 'Documenti');
    await screenshot(page, '06-documenti-mobile.png');
    await page.evaluate(async () => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    assert.equal(scope, server.url);
    await context.setOffline(true);
    await page.reload();
    await heading(page, 'Documenti');
    await button(page, 'Aggiungi documenti').click();
    await page.locator('input[type=file]').setInputFiles([pdf, png]);
    await page.getByLabel('Informazione collegata').selectOption({ label: 'Hotel Shinjuku' });
    await button(page, 'Salva file').click();
    await byText(page, pdf.name).waitFor();
    await page.getByRole('link', { name: new RegExp(pdf.name) }).click();
    await heading(page, pdf.name);
    await byText(page, 'Pagina 1 di 2').waitFor();
    assert.ok(await page.locator('canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0));
    await button(page, 'Pagina successiva').click();
    await byText(page, 'Pagina 2 di 2').waitFor();
    await button(page, 'Pagina precedente').click();
    await byText(page, 'Pagina 1 di 2').waitFor();
    await screenshot(page, '07-visualizzatore-pdf-mobile.png');
    const docDownload = page.waitForEvent('download');
    await button(page, 'Esporta file').click();
    assert.equal(digest(await readFile(await (await docDownload).path())), digest(pdf.buffer));
    await button(page, 'Indietro a Documenti').click();
    await heading(page, 'Documenti');
    await page.getByRole('button', { name: 'Menu documento ' + pdf.name }).click();
    await button(page, 'Rinomina o collega').click();
    await page.getByLabel('Nome visualizzato').fill('Biglietto rinominato');
    await button(page, 'Salva documento').click();
    await byText(page, 'Biglietto rinominato').waitFor();
    await page.goto(server.url + '#' + path);
    await heading(page, 'Giappone');
    assert.ok(await link(page, '5 allegati di Hotel Shinjuku').isVisible());
    await button(page, 'Menu di Giappone').click();
    await link(page, 'Esporta backup').click();
    await heading(page, 'Backup e ripristino');
    await screenshot(page, '08-backup-mobile.png');
    const backupDownload = page.waitForEvent('download');
    await button(page, 'Esporta viaggio').click();
    await button(page, 'Scarica ZIP').click();
    const archive = await backupDownload;
    const bytes = await readFile(await archive.path());
    assert.equal(bytes.subarray(0, 2).toString('ascii'), 'PK');
    await page.locator('input[name=backup]').setInputFiles({ name: 'backup.zip', buffer: bytes, mimeType: 'application/zip' });
    await button(page, 'Verifica e importa').click();
    await button(page, 'Importa i dati').click();
    await byText(page, 'Importazione completata.').waitFor();
    const saved = await repositoryState(page);
    assert.equal(saved.trips.filter(row => row.name === 'Giappone').length, 2);
    assert.equal(saved.files.filter(row => row.name === 'Biglietto rinominato').length, 2);
    assert.ok(saved.files.filter(row => row.name === 'Biglietto rinominato').every(row => saved.items.some(item => item.id === row.itemId && item.tripId === row.tripId)));
    await page.goto(server.url + '#/');
    await heading(page, 'I miei viaggi');
    assert.equal(await link(page, 'Apri Giappone').count(), 2);
    await context.setOffline(false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Edge · Categorie indipendenti, checklist, conversione atomica e cancellazioni correlate', { timeout: 60_000 }, async () => {
  const { context, page, errors } = await setup(430);
  try {
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    const fixture = demo();
    await seed(page, fixture);
    await page.reload();
    await link(page, 'Apri Giappone').waitFor();
    const path = '/trip/' + fixture.trip.id;
    await page.goto(server.url + '#' + path + '/notes');
    await heading(page, 'Note');
    await page.getByRole('link', { name: /Cose da fare/ }).click();
    await heading(page, 'Cose da fare');
    await page.getByRole('checkbox', { name: 'Completa Acquistare una eSIM' }).check();
    await button(page, 'Completate (2)').click();
    await byText(page, 'Acquistare una eSIM').waitFor();
    await page.goBack();
    await heading(page, 'Note');
    await page.getByRole('link', { name: /Appunti veloci/ }).click();
    await heading(page, 'Appunti veloci');
    await page.getByRole('textbox', { name: 'Testo dell’appunto' }).fill('Appunto da convertire\nRiga successiva');
    await button(page, 'Salva appunto').click();
    const savedNote = page.locator('.note-card').filter({ hasText: 'Appunto da convertire' });
    await savedNote.getByRole('button', { name: 'Menu appunto' }).click();
    await savedNote.getByRole('link', { name: 'Trasforma in informazione' }).click();
    await heading(page, 'Trasforma in informazione');
    await page.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Musei e templi' });
    await button(page, 'Salva informazione').click();
    await button(page, 'Trasforma appunto').click();
    await heading(page, 'Appunti veloci');
    const afterConversion = await repositoryState(page);
    assert.equal(afterConversion.notes.some(row => row.text.startsWith('Appunto da convertire')), false);
    assert.equal(afterConversion.items.filter(row => row.title === 'Appunto da convertire').length, 1);
    const paris = fixture.rows.get('Parigi').trip;
    await page.goto(server.url + '#/trip/' + paris.id + '/notes');
    await heading(page, 'Note');
    await button(page, 'Nuova categoria').click();
    await page.getByLabel('Nome', { exact: true }).fill('Musei');
    await button(page, 'Musei e templi').click();
    await button(page, 'Salva categoria').click();
    await byText(page, 'Musei e templi').waitFor();
    await button(page, 'Menu categoria Musei e templi').click();
    await button(page, 'Modifica categoria').click();
    await page.getByLabel('Nome', { exact: true }).fill('Musei di Parigi');
    await button(page, 'Salva categoria').click();
    await byText(page, 'Musei di Parigi').waitFor();
    await page.goto(server.url + '#' + path + '/notes');
    await heading(page, 'Note');
    await byText(page, 'Musei e templi').waitFor();
    await button(page, 'Menu categoria Musei e templi').click();
    await page.locator('.menu[open]').getByRole('button', { name: 'Elimina categoria' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina categoria' }).click();
    const general = page.getByRole('link', { name: /Generale/ });
    await general.click();
    await heading(page, 'Generale');
    await byText(page, 'Appunto da convertire').waitFor();
    await page.goto(server.url + '#' + path + '/info/' + fixture.hotel.id);
    await heading(page, 'Hotel Shinjuku');
    await button(page, 'Menu informazione').click();
    await page.locator('.menu[open]').getByRole('button', { name: 'Elimina informazione' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina informazione' }).click();
    await heading(page, 'Note');
    const afterDeletion = await repositoryState(page);
    assert.equal(afterDeletion.files.filter(row => row.itemId === fixture.hotel.id).length, 0);
    assert.equal(afterDeletion.blobs.length, afterDeletion.files.length + afterDeletion.covers.length);
    await page.goto(server.url + '#' + path);
    await heading(page, 'Giappone');
    await button(page, 'Menu di Giappone').click();
    await page.locator('.menu[open]').getByRole('button', { name: 'Elimina viaggio' }).click();
    const confirmation = page.getByRole('dialog');
    assert.match(await confirmation.innerText(), /informazioni.*documenti/);
    await confirmation.getByRole('button', { name: 'Elimina viaggio' }).click();
    await heading(page, 'I miei viaggi');
    const remaining = await repositoryState(page);
    assert.equal(remaining.trips.some(row => row.id === fixture.trip.id), false);
    assert.equal(Object.values(remaining).flat().some(row => row.tripId === fixture.trip.id), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Edge · Migrazione IndexedDB 1→2, quota simulata e rollback transazionale', { timeout: 55_000 }, async () => {
  const { context, page, errors } = await setup(768);
  try {
    await page.goto(server.url + 'assets/icon.svg');
    await page.evaluate(async () => {
      const { databaseName, upgradeSchema } = await import('/ithaca-next/src/db.js');
      const { record, generalCategory } = await import('/ithaca-next/src/model.js');
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
          upgradeSchema(request.result, request.transaction, 0, 1);
          const trip = record({ name: 'Viaggio da schema 1', color: 'terra', startDate: null, endDate: null });
          request.transaction.objectStore('trips').add(trip);
          request.transaction.objectStore('categories').add(generalCategory(trip.id));
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    });
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    await link(page, 'Apri Viaggio da schema 1').click();
    await heading(page, 'Viaggio da schema 1');
    await link(main(page), 'Documenti').click();
    await heading(page, 'Documenti');
    await button(page, 'Aggiungi documenti').click();
    await page.locator('input[type=file]').setInputFiles(png);
    await button(page, 'Salva file').click();
    await byText(page, png.name).waitFor();
    const old = await repositoryState(page);
    await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 1, usage: 1 }); });
    await button(page, 'Aggiungi documenti').click();
    await page.locator('input[type=file]').setInputFiles(pdf);
    await button(page, 'Salva file').click();
    await page.getByRole('alert').filter({ hasText: 'Spazio insufficiente per salvare' }).waitFor();
    assert.deepEqual(await repositoryState(page), old);
    await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 1e9, usage: 0 }); });
    await page.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      const attempts = new Map();
      window.ithacaTestStorageFault = 'quota';
      IDBObjectStore.prototype.add = function (row, key) {
        if (this.name === 'blobs') {
          const fault = window.ithacaTestStorageFault;
          const writes = (attempts.get(fault) ?? 0) + 1;
          attempts.set(fault, writes);
          if (writes === 2) {
            if (fault === 'memory') throw new RangeError('Memoria di prova');
            throw new DOMException('Quota di prova', 'QuotaExceededError');
          }
        }
        return add.call(this, row, key);
      };
    });
    await page.locator('input[type=file]').setInputFiles([pdf, { name: 'Allegato grande.pdf', mimeType: 'application/pdf', buffer: Buffer.from(samplePdf(1)) }]);
    await button(page, 'Salva file').click();
    await page.getByRole('alert').filter({ hasText: 'Spazio insufficiente per salvare' }).waitFor();
    const unchanged = await repositoryState(page);
    assert.deepEqual(unchanged, old);
    await page.evaluate(() => { window.ithacaTestStorageFault = 'memory'; });
    await button(page, 'Salva file').click();
    await page.getByRole('alert').filter({ hasText: 'Memoria insufficiente' }).waitFor();
    assert.deepEqual(await repositoryState(page), old);
    await button(page, 'Chiudi').click();
    await page.reload();
    await heading(page, 'Documenti');
    await byText(page, png.name).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

async function writeLargePdf(path, size) {
  const sample = Buffer.from(samplePdf(0, 2));
  const index = sample.indexOf('\nxref\n') + 1;
  const xref = size - 512;
  const streamHeader = '8 0 obj\n<< /Length 0000000000 >>\nstream\n';
  const streamTail = '\nendstream\nendobj\n';
  const streamSize = xref - streamTail.length - index - streamHeader.length;
  const end = sample.subarray(index).toString('ascii')
    .replace('xref\n0 8\n', 'xref\n0 9\n')
    .replace('trailer\n<< /Size 8', String(index).padStart(10, '0') + ' 00000 n \ntrailer\n<< /Size 9')
    .replace(/startxref\n\d+/, 'startxref\n' + xref);
  const file = await open(path, 'wx');
  try {
    await file.write(sample.subarray(0, index));
    await file.write(streamHeader.replace('0000000000', String(streamSize).padStart(10, '0')));
    await file.write(Buffer.from(streamTail + end), 0, streamTail.length + end.length, xref - streamTail.length);
  } finally { await file.close(); }
}

test('Edge · PDF di 260 MiB, ZIP oltre 250 MB, cancellazione e ripristino offline', { timeout: 125_000 }, async () => {
  const { context, page, errors } = await setup(390);
  const scratch = await mkdtemp(join(tmpdir(), 'ithaca-next-test-'));
  const name = 'Collaudo PDF grande.pdf';
  const original = join(scratch, name);
  try {
    await writeLargePdf(original, 260 * 1024 * 1024);
    const originalHash = await digestFile(original);
    const originalSize = (await stat(original)).size;
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const trip = await addTrip(page, 'Archivio grande');
    await link(main(page), 'Documenti').click();
    await heading(page, 'Documenti');
    await context.setOffline(true);
    await button(page, 'Aggiungi documenti').click();
    await page.locator('input[type=file]').setInputFiles(original);
    await button(page, 'Salva file').click();
    await byText(page, name).waitFor(waitOptions);
    assert.equal((await repositoryState(page)).files[0].size, originalSize);
    await page.getByRole('link', { name: new RegExp(name, 'u') }).click();
    await byText(page, 'Pagina 1 di 2').waitFor();
    await button(page, 'Pagina successiva').click();
    await byText(page, 'Pagina 2 di 2').waitFor().catch(async error => {
      throw new Error('Visualizzatore PDF: ' + await page.locator('.preview').innerText(), { cause: error });
    });
    await page.goto(server.url + '#/settings/backup');
    await heading(page, 'Backup e ripristino');
    // Fail any attempt by the backup path to read an entire large Blob.
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function () {
        if (this.size > 262_144) throw new RangeError('Lettura di prova non incrementale');
        return read.call(this);
      };
    });
    await button(page, 'Esporta tutti i viaggi').click();
    await button(page, 'Scarica ZIP').waitFor({ timeout: 35_000 });
    const primaryDownload = page.waitForEvent('download');
    await button(page, 'Scarica ZIP').click();
    const zip = await primaryDownload;
    const zipPath = await zip.path();
    assert.ok((await stat(zipPath)).size > 250_000_000);
    await page.goto(server.url + '#' + trip + '/documents');
    await button(page, 'Menu documento ' + name).click();
    await page.locator('.menu[open]').getByRole('button', { name: 'Elimina' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina documento' }).click();
    await heading(page, 'Documenti');
    await byText(page, 'Nessun documento').waitFor();
    const cleaned = await repositoryState(page);
    assert.equal(cleaned.files.length, 0);
    assert.equal(cleaned.blobs.length, 0);
    await page.goto(server.url + '#/settings');
    await byText(page, 'Documenti e copertine: 0 B.').waitFor();
    await page.goto(server.url + '#/settings/backup');
    await page.locator('input[name=backup]').setInputFiles(zipPath);
    await button(page, 'Verifica e importa').click();
    await button(page, 'Importa i dati').waitFor({ timeout: 35_000 });
    await button(page, 'Importa i dati').click();
    await byText(page, 'Importazione completata.').waitFor(waitOptions);
    const restored = await repositoryState(page);
    assert.equal(restored.files[0].size, originalSize);
    assert.equal(restored.blobs[0].size, originalSize);
    await page.goto(server.url + '#/trip/' + restored.files[0].tripId + '/documents/' + restored.files[0].id);
    await heading(page, name);
    const restoredDownload = page.waitForEvent('download');
    await button(page, 'Esporta file').click();
    assert.equal(await digestFile(await (await restoredDownload).path()), originalHash);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await unlink(original).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(scratch);
  }
});

test('Edge · Memoria insufficiente durante lo ZIP, ripristino in parti e invocazione di Web Share', { timeout: 70_000 }, async () => {
  const { context, page, errors } = await setup(390);
  try {
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    const trip = await addTrip(page, 'Backup di prova in parti');
    await link(main(page), 'Documenti').click();
    await button(page, 'Aggiungi documenti').click();
    await page.locator('input[type=file]').setInputFiles(pdf);
    await button(page, 'Salva file').click();
    await byText(page, pdf.name).waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.goto(server.url + '#/settings/backup');
    await heading(page, 'Backup e ripristino');
    await page.evaluate(() => {
      let failed = false;
      window.Blob = new Proxy(Blob, {
        construct(target, args, receiver) {
          if (args[1]?.type === 'application/zip' && !failed) {
            failed = true;
            throw new RangeError('Memoria di prova durante la composizione dello ZIP');
          }
          return Reflect.construct(target, args, receiver);
        }
      });
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: data => data.files[0].type === 'application/zip' });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async data => {
        window.ithacaTestShare = { name: data.files[0].name, type: data.files[0].type, active: navigator.userActivation.isActive };
        throw new DOMException('Condivisione annullata nel test', 'AbortError');
      } });
    });
    await button(page, 'Esporta tutti i viaggi').click();
    await heading(page, 'Backup in più parti');
    await button(page, 'Prepara parte').click();
    await button(page, 'Condividi').click();
    const shared = await page.evaluate(() => window.ithacaTestShare);
    assert.match(shared.name, /parte-1-di-2\.zip$/);
    assert.equal(shared.type, 'application/zip');
    assert.equal(shared.active, true);
    await byText(page, '0 di 2 parti inviate a download o condivisione.').waitFor();
    const firstDownload = page.waitForEvent('download');
    await button(page, 'Scarica parte 1').click();
    const firstPart = await firstDownload;
    await button(page, 'Prepara parte').click();
    const secondDownload = page.waitForEvent('download');
    await button(page, 'Scarica parte 2').click();
    const secondPart = await secondDownload;
    const input = page.locator('input[name=backup]');
    await input.setInputFiles(await firstPart.path());
    await button(page, 'Verifica e importa').click();
    await page.getByRole('alert').filter({ hasText: 'Seleziona tutte le parti' }).waitFor();
    const count = (await repositoryState(page)).trips.length;
    await input.setInputFiles([await secondPart.path(), await firstPart.path()]);
    await button(page, 'Verifica e importa').click();
    await button(page, 'Importa i dati').click();
    await byText(page, 'Importazione completata.').waitFor();
    const restored = await repositoryState(page);
    assert.equal(restored.trips.length, count + 1);
    const copy = restored.files.find(file => !trip.endsWith(file.tripId));
    await page.goto(server.url + '#/trip/' + copy.tripId + '/documents/' + copy.id);
    const proof = page.waitForEvent('download');
    await button(page, 'Esporta file').click();
    assert.equal(await digestFile(await (await proof).path()), digest(pdf.buffer));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Edge · Editor multi-tratta, costi e pagamenti aggiornati nelle proiezioni', { timeout: 65_000 }, async () => {
  const { context, page, errors } = await setup(390);
  try {
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    const start = addDays(today(), 10);
    const end = addDays(start, 5);
    const path = await addTrip(page, 'Dalla costa al Giappone', start, end);
    await link(page, 'Aggiungi trasporto').click();
    await heading(page, 'Nuova informazione');
    assert.equal(await page.getByLabel('Profilo', { exact: true }).inputValue(), 'transport');
    await page.getByLabel('Titolo', { exact: true }).fill('Prenotazione A/R');
    const first = page.locator('[data-leg]').nth(0);
    await first.getByLabel('Mezzo').selectOption({ label: 'Aereo' });
    await first.getByLabel('Ruolo').selectOption({ label: 'Andata' });
    await first.getByLabel('Da', { exact: true }).fill('Roma');
    await first.getByLabel('A', { exact: true }).fill('Tokyo');
    await first.getByLabel('Partenza', { exact: true }).fill(start);
    await first.getByLabel('Arrivo', { exact: true }).fill(addDays(start, 1));
    await button(page, 'Aggiungi tratta').click();
    const second = page.locator('[data-leg]').nth(1);
    await second.getByLabel('Ruolo').selectOption({ label: 'Ritorno' });
    await second.getByLabel('Da', { exact: true }).fill('Tokyo');
    await second.getByLabel('A', { exact: true }).fill('Roma');
    await second.getByLabel('Partenza', { exact: true }).fill(end);
    await button(page, 'Costo').click();
    await page.getByLabel('Importo totale').fill('140,50');
    await page.getByLabel('Importo pagato').fill('20');
    await button(page, 'Costo').click();
    await button(page, 'Salva informazione').click();
    await heading(page, 'Dalla costa al Giappone');
    await byText(page, 'Roma → Tokyo').waitFor();
    await byText(page, 'Tokyo → Roma').waitFor();
    assert.equal(await main(page).getByText(/140,50/).count(), 0);
    await link(main(page), 'Spese').click();
    await heading(page, 'Spese');
    assert.equal(await page.getByRole('link', { name: /Prenotazione A\/R/ }).count(), 1);
    await button(page, 'Modifica costo di Prenotazione A/R').click();
    const costDialog = page.getByRole('dialog');
    await costDialog.getByLabel('Importo totale').fill('10');
    await costDialog.getByRole('button', { name: 'Salva costo' }).click();
    await costDialog.getByRole('alert').filter({ hasText: 'L’importo pagato non può superare il costo' }).waitFor();
    await costDialog.getByLabel('Importo totale').fill('140,50');
    await costDialog.getByLabel('Importo pagato').fill('140,50');
    await costDialog.getByRole('button', { name: 'Salva costo' }).click();
    await button(page, 'Pagati (1)').waitFor();
    const state = await repositoryState(page);
    assert.equal(state.items[0].cost.paid, 14050);
    assert.equal(state.items[0].legs.length, 2);
    await page.goto(server.url + '#' + path + '/edit');
    await heading(page, 'Modifica viaggio');
    await page.getByLabel('Ritorno', { exact: true }).fill(addDays(start, -1));
    await byText(page, 'Il ritorno non può precedere la partenza.').waitFor();
    assert.equal(await page.getByLabel('Ritorno', { exact: true }).evaluate(input => input.checkValidity()), false);
    await page.getByLabel('Ritorno', { exact: true }).fill(end);
    const photo = await readFile(new URL('../assets/icon-192.png', import.meta.url));
    await page.locator('input[name=cover]').setInputFiles({ name: 'Copertina di prova.png', mimeType: 'image/png', buffer: photo });
    await button(page, 'Salva modifiche').click();
    await heading(page, 'Dalla costa al Giappone');
    const withCover = await repositoryState(page);
    assert.equal(withCover.covers.length, 1);
    assert.equal(withCover.covers[0].mime, 'image/webp');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Edge · Aggiornamento PWA attende l’editor, mantiene IndexedDB e riparte offline', { timeout: 60_000 }, async () => {
  const { context, page, errors } = await setup(390, 900, true);
  try {
    await page.goto(server.url);
    await heading(page, 'I miei viaggi');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const cdp = await context.newCDPSession(page);
    const { installabilityErrors: installation } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installation, []);
    const start = addDays(today(), 2);
    const path = await addTrip(page, 'Prova aggiornamento', start, addDays(start, 4));
    await page.goto(server.url + '#' + path + '/info/new');
    await heading(page, 'Nuova informazione');
    await page.getByLabel('Titolo', { exact: true }).fill('Bozza durante un aggiornamento');
    buildTag = '-versione-di-collaudo';
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await button(page, 'Aggiorna').waitFor();
    assert.equal(await button(page, 'Aggiorna').isDisabled(), true);
    await button(page, 'Salva informazione').click();
    await page.waitForFunction(() => document.querySelector('#update button')?.disabled === false);
    await Promise.all([page.waitForEvent('load', { timeout: 20_000 }), button(page, 'Aggiorna').click()]);
    await page.waitForFunction(() => !document.querySelector('#update button'));
    await context.setOffline(true);
    await page.reload();
    const state = await repositoryState(page);
    assert.equal(state.items.filter(row => row.title === 'Bozza durante un aggiornamento').length, 1);
    assert.equal(state.trips.some(row => row.name === 'Prova aggiornamento'), true);
    assert.deepEqual(errors, []);
  } finally { buildTag = ''; await context.close(); }
});
