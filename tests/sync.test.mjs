import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generalCategory, newItem, record } from '../src/model.js';
import { makeOperation, projectTrip, validateOperation } from '../src/sync/operations.js';

const event = (store, before, after, parents = [], details = {}) => ({
  store, id: (after ?? before).id, before, after, parents, ...details
});

function timeline() {
  const at = '2026-04-04T20:00:00.000Z';
  const trip = record({ name: 'Cina', color: 'terra', startDate: null, endDate: null }, at);
  const category = generalCategory(trip.id);
  const item = newItem(trip.id, category.id, { title: 'Albergo', place: 'Pechino' });
  const op = (id, ...events) => validateOperation({ ...makeOperation('sintetico', trip.id, events), id });
  const base = op('inizio', event('trips', null, trip), event('categories', null, category), event('items', null, item));
  return { op, trip, item, base };
}

test('Registro Drive · campi indipendenti convergono con orologi discordanti e consegna fuori ordine', () => {
  const { op, item, base } = timeline();
  const title = { ...op('a', event('items', item, { ...item, title: 'Albergo nuovo' }, [base.id])), at: '2034-01-01T10:00:00Z' };
  const place = { ...op('z', event('items', item, { ...item, place: 'Shanghai' }, [base.id])), at: '2010-01-01T10:00:00Z' };
  assert.equal(projectTrip([place]).waiting, 1);
  const snapshot = projectTrip([place, title, base]);
  assert.equal(snapshot.waiting, 0);
  assert.equal(snapshot.conflicts.length, 0);
  assert.equal(snapshot.data.items[0].title, 'Albergo nuovo');
  assert.equal(snapshot.data.items[0].place, 'Shanghai');
  assert.equal(snapshot.data.items[0].createdAt, item.createdAt);
  assert.deepEqual(projectTrip([base, title, place]).data, snapshot.data);
});

test('Registro Drive · eliminazione concorrente preserva l’Item e ammette una scelta causale', () => {
  const { op, item, base } = timeline();
  const proposal = { ...item, title: 'Una modifica da recuperare' };
  const deleted = op('a-delete', event('items', item, null, [base.id]));
  const edited = op('b-edit', event('items', item, proposal, [base.id]));
  const conflict = projectTrip([deleted, edited, base]);
  assert.equal(conflict.data.items[0].title, proposal.title);
  assert.deepEqual(conflict.conflicts[0].variants.map(value => value.value), [null, proposal]);
  const resolved = op('c-restore', event('items', proposal, proposal, [deleted.id, edited.id], { resolve: ['$record'] }));
  assert.equal(projectTrip([resolved, edited, base, deleted]).conflicts.length, 0);
  assert.equal(projectTrip([resolved, edited, base, deleted]).data.items.length, 1);
});

test('Registro Drive · allegati dello stesso ID con SHA diverse rimangono riconciliabili', () => {
  const { op, trip, base } = timeline();
  const file = record({ name: 'Documento.pdf', originalName: 'Documento.pdf', tripId: trip.id, itemId: null,
    label: null, size: 12, mime: 'application/pdf' });
  const descriptor = letter => ({ remoteId: 'sintetico-' + letter, size: file.size, mime: file.mime, sha: letter.repeat(64) });
  const first = op('a-first', event('files', null, file, [], { asset: descriptor('a') }));
  const second = op('b-second', event('files', null, file, [], { asset: descriptor('b') }));
  const renamed = { ...file, name: 'Conferma.pdf' };
  const rename = op('c-rename', event('files', file, renamed, [first.id, second.id], { asset: descriptor('b') }));
  const pending = projectTrip([base, first, second, rename]);
  assert.equal(pending.data.files.length, 1);
  assert.equal(pending.data.files[0].name, renamed.name);
  assert.equal(pending.conflicts[0].field, '$asset');
  assert.deepEqual(pending.conflicts[0].variants.map(option => option.value), [descriptor('a'), descriptor('b')]);
  const chosen = op('d-resolve', event('files', renamed, renamed, [rename.id], { resolve: ['$asset'], asset: descriptor('a') }));
  assert.equal(projectTrip([base, first, second, rename, chosen]).conflicts.length, 0);
  assert.deepEqual(projectTrip([base, first, second, rename, chosen]).assets.get(file.id), descriptor('a'));
});

test('Registro Drive · riferimenti errati e originali privi di impronta sono rifiutati', () => {
  const { op, trip, item, base } = timeline();
  const broken = op('errata', event('items', item, { ...item, title: 'Mai applicata' }, ['solo-viaggio']));
  const unrelated = op('solo-viaggio', event('trips', trip, { ...trip, name: 'Nuovo nome' }, [base.id]));
  assert.throws(() => projectTrip([base, unrelated, broken]), /Base di revisione/);
  const file = record({ name: 'Prova.pdf', originalName: 'Prova.pdf', tripId: trip.id, itemId: null,
    label: null, size: 12, mime: 'application/pdf' });
  assert.throws(() => validateOperation(op('file', event('files', null, file)), { remote: true }), /impronta valida/);
});
