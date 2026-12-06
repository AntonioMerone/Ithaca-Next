import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayRange, difference, nights, tripTiming, validDate, zonedInstant, nextDeparture } from '../src/dates.js';
import { validateDates, validateGraph, validateRecord, newItem, newLeg, newStay, inspectFile, safeLink, palette, tripPalette } from '../src/model.js';
import { createCost, payment, expenseTotals, formatMoney, parseMinor } from '../src/money.js';
import { itinerary, logistics, matches, searchTrip, tripData } from '../src/projections.js';
import { exportBackup, prepareBackup, readBackup, splitBackup } from '../src/backup.js';
import { classicZipMax, fitsSingleZip } from '../src/zip-write.js';
import { readLegacy } from '../src/legacy.js';
import { zipSync } from '../vendor/fflate-0.8.2.mjs';
import { demo, samplePdf, samplePng } from './fixtures.mjs';

test('Date bisestili, durata inclusiva, notti e cambi di ora', () => {
  assert.equal(validDate('2024-02-29'), true);
  assert.equal(validDate('2100-02-29'), false);
  assert.equal(addDays('2024-02-28', 2), '2024-03-01');
  assert.equal(difference('2027-03-27', '2027-03-29'), 2);
  assert.equal(difference('2027-10-30', '2027-11-01'), 2);
  assert.equal(dayRange('2027-03-27', '2027-03-29'), 3);
  assert.equal(nights('2027-03-27', '2027-03-29'), 2);
  assert.equal(zonedInstant('2027-03-28', '02:30', 'Europe/Rome'), null);
  assert.equal(zonedInstant('2027-10-31', '02:30', 'Europe/Rome'), null);
  assert.equal(zonedInstant('2027-03-28', '03:30', 'Europe/Rome'), Date.parse('2027-03-28T01:30:00Z'));
});

test('Date incomplete, countdown, giorno corrente e ritorno invertito', () => {
  assert.doesNotThrow(() => validateDates(null, '2027-12-01'));
  assert.doesNotThrow(() => validateDates('2027-12-01', null));
  assert.throws(() => validateDates('2027-12-02', '2027-12-01'), /non può precedere/);
  assert.equal(tripTiming({ startDate: '2027-12-01' }, '2027-11-30').label, '1 giorno alla partenza');
  assert.equal(tripTiming({ startDate: '2027-12-01' }, '2027-12-01').label, 'Parti oggi');
  assert.equal(tripTiming({ endDate: '2027-12-01' }, '2027-12-02').group, 'past');
  assert.equal(tripTiming({ endDate: '2027-12-01' }, '2027-11-30').group, 'undated');
  assert.equal(tripTiming({ startDate: '2027-12-01', endDate: '2027-12-03' }, '2027-12-02').label, 'Giorno 2 di 3');
});

test('Tratte multiple, arrivi, soggiorni, attività e assenza di doppio conteggio', () => {
  const { records, trip, flight, hotel, date } = demo('2027-10-01');
  const data = tripData(records, trip.id);
  const projection = itinerary(trip, data);
  assert.equal(logistics(data.items).transports.filter(entry => entry.item.id === flight.id).length, 2);
  assert.equal(projection.day(date(19)).events.find(row => row.kind === 'arrival').item.id, flight.id);
  assert.equal(projection.day(date(19)).events.find(row => row.kind === 'checkin').item.id, hotel.id);
  assert.equal(projection.day(date(20)).sleep[0].number, 2);
  assert.deepEqual(projection.day(date(20)).events.map(row => row.time), ['09:00', '13:00', null]);
  assert.deepEqual(projection.unplanned.map(row => row.title), ['Giornata a Nara']);
  assert.equal(projection.outside.length, 1);
  const cost = expenseTotals(data.items);
  assert.equal(cost.get('EUR').total, 235000n);
  assert.equal(cost.get('EUR').paid, 143000n);
  assert.equal(cost.get('EUR').due, 77000n);
  assert.equal(cost.get('EUR').unknown, 15000n);
  assert.equal(cost.get('JPY').total, 15500n);
  assert.equal(data.attachments(hotel.id).length, 3);
  assert.equal(nextDeparture(logistics(data.items).transports, Date.parse(date(18) + 'T09:00:00Z')).item.id, flight.id);
  const ambiguous = [{ leg: { departDate: date(18), departTime: '07:00' } }, ...logistics(data.items).transports];
  assert.equal(nextDeparture(ambiguous, Date.parse(date(18) + 'T09:00:00Z')), null);
  assert.equal(nextDeparture([{ leg: newLeg() }]), null);
  assert.equal(itinerary({ ...trip, startDate: date(21) }, data).day(date(20)).events.length, 0);
});

test('Unità minime, convalida pagamento, voci gratuite e cifre grandi', () => {
  assert.deepEqual(createCost('13,57', '1.23', 'EUR'), { amount: 1357, paid: 123, currency: 'EUR' });
  assert.equal(parseMinor('1500', 'JPY'), 1500);
  assert.equal(parseMinor('0,032', 'KWD'), 32);
  assert.throws(() => parseMinor('2.5', 'JPY'), /decimali/);
  assert.throws(() => createCost('6', '7', 'EUR'), /superare/);
  assert.throws(() => createCost('6', '-1', 'EUR'), /positivo/);
  assert.equal(payment(createCost('6', '', 'EUR')).state, 'unknown');
  assert.equal(payment(createCost('6', '2', 'EUR')).due, 400);
  assert.equal(payment(createCost('0', '0', 'EUR')).label, 'Gratuito');
  assert.equal(payment(createCost('0', '', 'EUR')).due, 0);
  assert.match(formatMoney(9007199254740991n, 'EUR'), /,91/);
});

test('Ricerca, scope per viaggio, checkbox e vincoli referenziali', () => {
  const { records, trip, hotel } = demo('2027-10-01');
  const data = tripData(records, trip.id);
  assert.equal(data.items.filter(row => row.check === false).length, 1);
  assert.equal(data.items.filter(row => row.check === true).length, 1);
  assert.equal(matches('sensoji', 'Tempio Sensō-ji'), true);
  assert.equal(searchTrip('shinjuku', data).filter(row => row.type === 'item')[0].row.id, hotel.id);
  assert.equal(searchTrip('quartier latin', data).length, 0);
  assert.equal(safeLink('javascript:alert(1)'), null);
  assert.equal(safeLink('https://user:pass@localhost'), null);
  assert.doesNotThrow(() => validateGraph(records));
  assert.throws(() => validateGraph({ ...records, categories: records.categories.filter(row => row.id !== hotel.categoryId) }), /Categoria/);
  assert.throws(() => validateGraph({ ...records, items: records.items.filter(row => row.id !== hotel.id) }), /documento/);
});

test('ZIP completo e singolo, allegato da 10 MB identico, ID rimappati e archivio corrotto rifiutato', async () => {
  const { records, blobs, trip, hotel } = demo('2027-10-01');
  const original = samplePdf(10);
  const first = records.files.find(file => file.itemId === hotel.id);
  const larger = new Blob([original], { type: 'application/pdf' });
  first.size = larger.size;
  blobs.set(first.id, larger);
  const snapshot = { ...records, blobs: [...blobs].map(([id, blob]) => ({ id, blob })) };
  const zip = await exportBackup(snapshot, trip.id);
  const imported = await readBackup(zip);
  assert.equal(imported.records.trips.length, 1);
  assert.notEqual(imported.records.trips[0].id, trip.id);
  const linked = imported.records.items.find(row => row.title === hotel.title);
  const restored = imported.records.files.find(file => file.name === first.name);
  assert.equal(restored.itemId, linked.id);
  assert.deepEqual(new Uint8Array(await imported.blobs.get(restored.id).arrayBuffer()), original);
  assert.equal((await readBackup(await exportBackup(snapshot))).records.trips.length, records.trips.length);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  bytes[bytes.length >> 1] ^= 0xff;
  await assert.rejects(() => readBackup(new Blob([bytes])), /integrità|alterato/);
  await assert.rejects(() => readBackup(new Blob([zipSync({ 'manifest.json': new Uint8Array([1]), 'data.json': new Uint8Array([1]),
    '../fuori.pdf': new Uint8Array([1]) })])), /Percorso/);
  assert.equal(await inspectFile(new Blob(['<html>...']), 'application/pdf'), false);
});

test('Backup in parti: ricomposizione byte per byte, ordine libero, parti mancanti, duplicate o estranee', async () => {
  const { records, blobs, trip } = demo('2027-10-01');
  const first = records.files[0];
  const bytes = samplePdf(1);
  first.size = bytes.length;
  blobs.set(first.id, new Blob([bytes], { type: first.mime }));
  const source = prepareBackup({ ...records, blobs: [...blobs].map(([id, blob]) => ({ id, blob })) }, trip.id);
  assert.equal(fitsSingleZip(source.data, [{ path: 'files/gigabyte.pdf', size: classicZipMax }]), false);
  const partition = splitBackup(source, 262_144);
  const volumes = [];
  for (let n = 1; n <= partition.count; n++) volumes.push(await partition.write(n));
  assert.ok(volumes.length > 3);
  const restored = await readBackup([...volumes].reverse());
  const restoredFile = restored.records.files.find(row => row.name === first.name);
  assert.deepEqual(new Uint8Array(await restored.blobs.get(restoredFile.id).arrayBuffer()), bytes);
  assert.equal(restored.records.trips.length, 1);
  assert.equal(restored.report.version, 2);
  await assert.rejects(() => readBackup(volumes.slice(1)), /prima parte/);
  await assert.rejects(() => readBackup(volumes.slice(0, -1)), /tutte le parti/);
  const repeated = [volumes[0], volumes[0], ...volumes.slice(2)];
  await assert.rejects(() => readBackup(repeated), /duplicate/);
  const mixed = [volumes[0], await splitBackup(source, 262_144).write(2), ...volumes.slice(2)];
  await assert.rejects(() => readBackup(mixed), /backup diversi/);
  const damaged = new Uint8Array(await volumes[1].arrayBuffer());
  damaged[150] ^= 0xff;
  await assert.rejects(() => readBackup([volumes[0], new Blob([damaged]), ...volumes.slice(2)]), /integrità|alterato/);
});

test('Compatibilità con un backup v1 sintetico con impronte Web Crypto', async () => {
  const { records, blobs } = demo('2027-10-01');
  const archive = { 'data.json': new TextEncoder().encode(JSON.stringify(records)) };
  for (const row of records.files) {
    const extension = row.mime === 'application/pdf' ? '.pdf' : '.png';
    archive['files/' + row.id + extension] = new Uint8Array(await blobs.get(row.id).arrayBuffer());
  }
  const impronte = {};
  for (const [name, content] of Object.entries(archive)) {
    impronte[name] = Buffer.from(await crypto.subtle.digest('SHA-256', content)).toString('hex');
  }
  const manifest = { tipo: 'ithaca-next-backup', versione: 1, ambito: 'completo', esportatoIl: '2027-10-01T10:00:00Z',
    contenuti: { viaggi: records.trips.length, informazioni: records.items.length, allegati: records.files.length }, impronte };
  const zip = new Blob([zipSync({ 'manifest.json': new TextEncoder().encode(JSON.stringify(manifest)), ...archive }, { level: 0 })]);
  const restored = await readBackup(zip);
  assert.equal(restored.records.trips.length, records.trips.length);
  assert.equal(restored.blobs.size, blobs.size);
  const first = restored.records.files.find(file => file.name === records.files[0].name);
  assert.deepEqual(new Uint8Array(await restored.blobs.get(first.id).arrayBuffer()),
    new Uint8Array(await blobs.get(records.files[0].id).arrayBuffer()));
});

test('Palette viaggi retrocompatibile e round trip di colore, note e copertina', async () => {
  const photo = new Blob([samplePng()], { type: 'image/png' });
  const fixture = demo('2027-10-01', photo);
  const { records, blobs, trip } = fixture;
  assert.equal(Object.keys(tripPalette).length, 10);
  for (const [key, [, hex]] of Object.entries(palette)) assert.equal(tripPalette[key][1], hex);
  const paris = fixture.rows.get('Parigi').trip;
  paris.color = 'bordeaux';
  trip.color = 'azzurro';
  assert.doesNotThrow(() => validateGraph(records));
  assert.throws(() => validateRecord('categories', { ...records.categories[0], color: 'bordeaux' }), /Colore non valido/);
  records.notes[0].createdAt = '2027-03-01T10:00:00.000Z';
  records.notes[0].updatedAt = '2027-07-01T10:00:00.000Z';
  records.notes[1].createdAt = '2027-04-01T10:00:00.000Z';
  records.notes[1].updatedAt = '2027-04-01T10:00:00.000Z';
  const restored = await readBackup(await exportBackup({ ...records, blobs: [...blobs].map(([id, blob]) => ({ id, blob })) }));
  const restoredParis = restored.records.trips.find(row => row.name === paris.name);
  const restoredTrip = restored.records.trips.find(row => row.name === trip.name);
  assert.equal(restoredParis.color, paris.color);
  assert.equal(restoredTrip.color, trip.color);
  assert.deepEqual(tripData(restored.records, restoredTrip.id).notes.map(row => row.createdAt),
    ['2027-04-01T10:00:00.000Z', '2027-03-01T10:00:00.000Z']);
  const cover = restored.records.covers.find(row => row.tripId === restoredParis.id);
  assert.deepEqual(new Uint8Array(await restored.blobs.get(cover.id).arrayBuffer()), samplePng());
});

test('Migrazioni JSON osservate e conservazione delle giornate relative', async () => {
  const first = { app: 'Ithaca', version: 1, data: { trips: [{ id: 't', title: 'Viaggio', currency: 'EUR' }],
    flights: [{ id: 'f', tripId: 't', date: '2027-06-02', from: 'Roma', to: 'Parigi', cost: 50, paidAmount: 10, paymentStatus: 'partial' }],
    checklistItems: [{ id: 'c', tripId: 't', title: 'Passaporto', completed: false }] } };
  const legacy1 = await readLegacy(new Blob([JSON.stringify(first)]));
  assert.equal(legacy1.records.items.find(row => row.type === 'transport').cost.paid, 1000);
  assert.equal(legacy1.records.items.find(row => row.title === 'Passaporto').check, false);
  for (const version of [3, 4]) {
    const data = { schemaVersion: version, trips: [{ id: 't', name: 'Senza date' }], groups: [{ id: 'g', tripId: 't', name: 'Visite' }],
      days: [{ id: 'd', tripId: 't', index: 3, place: 'Roma' }],
      items: [{ id: 'i', tripId: 't', groupId: 'g', dayId: 'd', title: 'Mostra', time: '10:00', itinerary: true, cost: 10, paid: 0 }] };
    const result = await readLegacy(new Blob([JSON.stringify({ app: 'Ithaca', version, data })]));
    assert.equal(result.records.items[0].legacyDayId, result.records.days[0].id);
    assert.equal(result.records.days[0].date, null);
    assert.equal(result.records.days[0].relative, 3);
    assert.equal(result.records.items[0].cost.paid, 0);
  }
  await assert.rejects(() => readLegacy(new Blob(['{"app":"Ithaca","version":2,"data":{}}'])), /Formato storico/);
});
