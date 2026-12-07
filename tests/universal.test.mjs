import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { emptyRecords, generalCategory, newItem, record } from '../src/model.js';
import { fileName, prepareFiles } from '../src/files.js';
import { prepareBackup, readBackup, splitBackup, writeSingleBackup } from '../src/backup.js';

const formats = [
  ['Conferma.pdf', 'application/pdf'],
  ['Contratto.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['Costi.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['Originale.zip', 'application/zip'], ['Ripresa.mp4', 'video/mp4'], ['Audio.mp3', 'audio/mpeg'],
  ['Biglietto.pkpass', 'application/vnd.apple.pkpass'], ['SenzaEstensione', ''],
  ['Originale.xyz123', 'application/x-ithaca-unrecognized'], ['Originale.xyz123', 'application/x-ithaca-unrecognized'],
  ['Parametri', 'text/plain;charset=utf-8'], ['Vuoto', ''], ['SoloDati.html', 'text/html']
];

test('Allegati universali · byte, nome, MIME, SHA-256 e associazioni sopravvivono ai due formati ZIP', async () => {
  const originals = formats.map(([name, mime], index) => new File([new Uint8Array(name === 'Vuoto' ? [] : [0, index, 255, 13])], name, { type: mime }));
  const prepared = await prepareFiles(originals);
  const data = emptyRecords();
  const trip = record({ name: 'Cina', color: 'terra', startDate: null, endDate: null });
  const category = generalCategory(trip.id);
  const item = newItem(trip.id, category.id, { title: 'Allegati associati' });
  data.trips.push(trip);
  data.categories.push(category);
  data.items.push(item);
  const blobs = prepared.map(({ name, mime, sha256, blob }, index) => {
    const row = record({ tripId: trip.id, itemId: index % 2 ? item.id : null, originalName: name,
      name, mime, sha256, size: blob.size, label: null });
    data.files.push(row);
    return { id: row.id, blob };
  });
  const backup = prepareBackup({ ...data, blobs });
  const parts = splitBackup(backup);
  const archives = await Promise.all([writeSingleBackup(backup),
    Promise.all(Array.from({ length: parts.count }, (_, index) => parts.write(index + 1)))]);
  for (const archive of archives) {
    const restored = await readBackup(archive);
    for (const [index, row] of restored.records.files.entries()) {
      const original = originals[index];
      const originalBytes = Buffer.from(await original.arrayBuffer());
      const blob = restored.blobs.get(row.id);
      assert.equal(row.originalName, original.name);
      assert.equal(fileName({ ...row, name: 'Nome visualizzato' }), original.name);
      assert.equal(row.mime, original.type || 'application/octet-stream');
      assert.equal(blob.type, row.mime);
      assert.equal(row.size, original.size);
      assert.equal(row.sha256, createHash('sha256').update(originalBytes).digest('hex'));
      assert.equal(row.itemId, index % 2 ? restored.records.items[0].id : null);
      assert.deepEqual(Buffer.from(await blob.arrayBuffer()), originalBytes);
    }
  }
  const corrupt = blobs.map((entry, index) => index ? entry : { ...entry, blob: new Blob(['abcd'], { type: entry.blob.type }) });
  await assert.rejects(() => writeSingleBackup(prepareBackup({ ...data, blobs: corrupt })), /Impronta del documento originale/);
});
