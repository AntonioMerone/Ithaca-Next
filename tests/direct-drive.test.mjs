import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createDriveClient, folderMime } from '../src/sync/drive-client.js';
import { discover, tags, verifySharedFolder } from '../src/sync/archive.js';
import { invitationResource, invitationURL, manageTripLink } from '../src/sync/sharing.js';
import { readRoute } from '../src/router.js';
import { simulatedDrive } from './drive-fixture.mjs';

const google = (fixture, actor, resource) => createDriveClient('synthetic-' + actor, { transport: fixture.fetch, resource, sleep: async () => {} });
const seedFolder = (drive, id, name, appProperties, parents = []) => drive.seed({ id, name, mimeType: folderMime, appProperties, parents });

test('Drive diretto · radici omonime, risorse permesse, chiave e revoca del link', async () => {
  const drive = simulatedDrive({ scoped: true });
  seedFolder(drive, 'primary', 'ITHACA', tags('archive'));
  seedFolder(drive, 'legacy', 'ITHACA', {});
  seedFolder(drive, 'unrelated', 'Archivio esterno', {});
  seedFolder(drive, 'trip-folder', 'Viaggio', tags('trip', { archive: 'primary', trip: 'synthetic-trip' }), ['primary']);
  const owner = google(drive, 'primary');
  assert.deepEqual((await discover(owner)).map(folder => folder.id).sort(), ['legacy', 'primary']);
  assert.deepEqual(await discover(google(drive, 'other')), []);
  const link = await manageTripLink(owner, 'trip-folder', 'POST');
  const href = invitationURL('https://example.invalid/Ithaca-Next/', link);
  const resource = invitationResource(readRoute(new URL(href).hash).query);
  assert.deepEqual(resource, { id: 'trip-folder', resourceKey: 'key-trip-folder' });
  await assert.rejects(verifySharedFolder(google(drive, 'other'), resource.id), { status: 404 });
  const guest = google(drive, 'other', resource);
  assert.equal((await verifySharedFolder(guest, resource.id)).appProperties.trip, 'synthetic-trip');
  await assert.rejects(guest.get('primary'), { status: 404 });
  await assert.rejects(manageTripLink(guest, 'trip-folder', 'POST'), /Solo il proprietario/);
  assert.equal(await manageTripLink(owner, 'trip-folder', 'DELETE'), null);
  await assert.rejects(verifySharedFolder(guest, resource.id), { status: 404 });
  assert.equal(readRoute('#invite=obsoleto').query.get('legacy'), '1');
});

test('Drive diretto · conferma a blocchi con HTTP 200, ripresa e originali integri', async () => {
  const drive = simulatedDrive({ overrideResume: true });
  seedFolder(drive, 'documents', 'Documenti', tags('documents'));
  const client = google(drive, 'primary');
  const bytes = Buffer.alloc(3 * 1024 * 1024 + 19, 53);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const metadata = { id: await client.generateId(), name: 'SenzaEstensione', mimeType: 'application/octet-stream',
    parents: ['documents'], appProperties: tags('asset', { sha }) };
  drive.loseResponse('asset');
  const blob = new Blob([bytes], { type: metadata.mimeType });
  const file = await client.upload(metadata, blob);
  assert.equal(file.sha256Checksum, sha);
  const sameFile = await client.upload(metadata, blob);
  assert.equal(sameFile.id, file.id);
  assert.equal(drive.files().filter(row => row.appProperties.kind === 'asset').length, 1);
  assert.deepEqual(Buffer.from(await (await client.download(file.id, bytes.length)).arrayBuffer()), bytes);
});
