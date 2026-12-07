import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createGateway } from '../worker/index.js';
import { createDriveClient } from '../src/sync/drive-client.js';
import { folderMime, mark, pairingCode, root, simulatedOfficialDrive, workerUrl } from './official-fixture.mjs';

const pairing = code => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
async function paired(gateway) {
  const answer = await gateway.request('/v1/pair', pairing(pairingCode));
  assert.equal(answer.status, 200);
  const session = await answer.json();
  assert.equal(session.root, root);
  assert.equal(session.account.id, 'viaggi');
  return { Authorization: 'Bearer ' + session.token };
}

test('Worker ufficiale · richiede origine e codice Ithaca, revoca le sessioni quando si ruota la chiave', async () => {
  const gateway = simulatedOfficialDrive();
  const path = '/v1/drive/v3/files/' + root;
  assert.equal((await gateway.request(path)).status, 401);
  assert.equal((await gateway.request('/v1/pair', pairing('a'.repeat(43)))).status, 401);
  assert.equal(gateway.drive.tokens(), 0);
  const auth = await paired(gateway);
  const foreign = await gateway.request(path, { headers: { ...auth, Origin: 'https://other.invalid' } });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), null);
  const authorized = await gateway.request(path, { headers: auth });
  assert.equal(authorized.status, 200);
  assert.equal(authorized.headers.get('Cache-Control'), 'no-store');
  assert.equal((await authorized.json()).id, root);
  const replaced = createGateway({ ...gateway.env, ITHACA_DEVICE_KEY: '56'.repeat(32) }, gateway.drive.fetch);
  const stale = await replaced(new Request(workerUrl + path, { headers: { ...auth, Origin: gateway.env.APP_ORIGIN } }));
  assert.equal(stale.status, 401);
});

test('Worker ufficiale · rinnova automaticamente i token Google e limita le risorse alla gerarchia ITHACA', async () => {
  const gateway = simulatedOfficialDrive();
  const auth = await paired(gateway);
  gateway.drive.seed({ id: 'foreign-parent', name: 'Estraneo', mimeType: folderMime, parents: ['my-drive'],
    appProperties: mark('trip', 'foreign-trip') });
  gateway.drive.seed({ id: 'foreign-child', name: 'Solo prova', mimeType: folderMime, parents: ['foreign-parent'],
    appProperties: mark('documents', 'foreign-trip') });
  const forFile = id => gateway.request('/v1/drive/v3/files/' + id, { headers: auth });
  assert.equal((await forFile('foreign-child')).status, 404);
  const arbitrary = '/v1/drive/v3/files?q=' + encodeURIComponent("trashed=false and (name='Estraneo')");
  assert.equal((await gateway.request(arbitrary, { headers: auth })).status, 400);
  const removed = await gateway.request('/v1/drive/v3/files/' + root, { method: 'DELETE', headers: auth });
  assert.equal(removed.status, 404);
  const changes = await gateway.request('/v1/drive/v3/changes?pageToken=0', { headers: auth });
  const parsed = await changes.json();
  assert.ok(parsed.changes.every(change => change.fileId === root));
  gateway.drive.revokeOnce();
  assert.equal((await forFile(root)).status, 200);
  assert.equal(gateway.drive.tokens(), 2);
});

test('Worker ufficiale · upload a blocchi riservato al dispositivo, ripresa e verifica byte per byte', async () => {
  const gateway = simulatedOfficialDrive();
  const auth = await paired(gateway);
  const second = await paired(gateway);
  const tripId = 'synthetic-trip';
  let blockedTicket;
  const drive = createDriveClient(auth.Authorization.slice(7), { sleep: async () => {}, async transport(url, args) {
    const result = await gateway.request('/v1' + url.pathname + url.search, args);
    if (args.method === 'POST' && url.searchParams.get('uploadType') === 'resumable' && result.ok) {
      const ticket = new URL(result.headers.get('Location'));
      assert.equal(ticket.searchParams.has('upload_id'), false);
      assert.equal(ticket.searchParams.has('ithaca_ticket'), true);
      blockedTicket = (await gateway.request('/v1' + ticket.pathname + ticket.search,
        { method: 'PUT', headers: { ...second, 'Content-Range': 'bytes */1' } })).status;
    }
    return result;
  } });
  const trip = await drive.createFolder({ id: await drive.generateId(), name: 'Cina', appProperties: mark('trip', tripId), parents: [root] });
  const docs = await drive.createFolder({ id: await drive.generateId(), name: 'Documenti', appProperties: mark('documents', tripId), parents: [trip.id] });
  const mimeType = 'application/x-ithaca-test';
  const contents = Buffer.alloc(3 * 1024 * 1024 + 19, 79);
  const sha = createHash('sha256').update(contents).digest('hex');
  const metadata = { id: await drive.generateId(), name: 'Originale.ignoto', mimeType,
    parents: [docs.id], appProperties: mark('asset', tripId, { logical: 'original', sha }) };
  gateway.drive.loseResponse('asset');
  const uploaded = await drive.upload(metadata, new Blob([contents], { type: mimeType }));
  assert.equal(blockedTicket, 404);
  assert.equal(uploaded.sha256Checksum, sha);
  const received = await drive.download(uploaded.id, contents.length);
  assert.deepEqual(Buffer.from(await received.arrayBuffer()), contents);
  const empty = await drive.upload({ ...metadata, id: await drive.generateId(), name: 'Vuoto',
    appProperties: mark('asset', tripId, { logical: 'empty', sha: createHash('sha256').digest('hex') }) }, new Blob([], { type: mimeType }));
  assert.equal(empty.size, '0');
  const illegitimate = await gateway.request('/v1/drive/v3/files', { method: 'POST', headers: auth,
    body: JSON.stringify({ id: 'outside', name: 'Sbagliato', mimeType: folderMime, parents: [docs.id], appProperties: mark('trip', 'outside') }) });
  assert.equal(illegitimate.status, 403);
});
