import { newId, requireValue, stamp, validateGraph } from '../model.js';
import { assetStores, equal, makeOperation, projectTrip, rowKey, sharedStores, validateOperation } from './operations.js';

export const syncStores = ['syncState', 'syncLog', 'syncQueue', 'syncLinks', 'syncAssets', 'syncMedia', 'syncConflicts', 'syncRevisions'];
const tripOf = (store, row) => store === 'trips' ? row.id : row.tripId;
const forTrip = async (t, store, id) => store === 'trips' ? [await t.get(store, id)].filter(Boolean) : t.by(store, 'tripId', id);
const fields = row => {
  if (!row) return row;
  const { revision, updatedAt, ...content } = row;
  return content;
};

export function createSyncStorage(transact, stores, changed) {
  const read = (names, fn) => transact(names, 'readonly', fn);
  const write = fn => transact(stores, 'readwrite', fn);
  const state = t => t.get('syncState', 'binding');
  const guestState = (t, id) => t.get('syncState', 'guest/' + id);
  const guestRows = async t => (await t.all('syncState')).filter(row => row.id.startsWith('guest/'));
  const accountKey = id => 'drive-account/' + id;
  const ownerKey = id => 'drive-trip/' + id;
  const ownerOf = async (t, id) => (await t.get('syncState', ownerKey(id)))?.value;
  const assign = (t, trip, account) => t.put('syncState', { id: ownerKey(trip), value: account });
  const savedAccount = async (t, id) => (await t.get('syncState', accountKey(id)))?.value;
  const saveAccount = (t, binding) => t.put('syncState', { id: accountKey(binding.account.id), value: binding });
  const history = (t, tripId) => t.by('syncLog', 'tripId', tripId);
  const uploadMark = (id, assetId) => id + '/' + assetId;
  const fileIds = op => op?.events.filter(event => event.store === 'files' && event.after).map(event => event.id) ?? [];

  async function migrate(t) {
    if (await t.get('syncState', 'direct-drive-v3')) return;
    const binding = await state(t);
    const guests = await guestRows(t);
    const guestIds = new Set(guests.map(row => row.value.trip));
    if (binding) {
      await saveAccount(t, binding);
      const localImports = new Set((await t.get('syncState', 'imports'))?.value ?? []);
      const ids = new Set([...(await t.all('trips')).map(trip => trip.id), ...(await t.all('syncQueue')).map(op => op.tripId)]);
      for (const id of ids) if (!guestIds.has(id) && !localImports.has(id)) await assign(t, id, binding.account.id);
    }
    for (const row of guests) {
      if (!row.value.token) continue;
      const { trip, root, device } = row.value;
      await t.put('syncState', { id: row.id, value: { trip, root, device, legacy: true } });
    }
    for (const row of await t.all('syncState')) if (row.id.startsWith('owner-invite/')) await t.remove('syncState', row.id);
    await t.remove('syncState', 'officialDevice');
    const mode = (await t.get('syncState', 'driveMode'))?.value;
    if (mode === 'official') await t.remove('syncState', 'driveMode');
    await t.put('syncState', { id: 'direct-drive-v3', value: true });
  }

  async function materialize(t, tripId, operations) {
    const projection = projectTrip(operations);
    const { data, states, assets, conflicts } = projection;
    const incomplete = (!data.trips.length || !data.categories.some(row => row.isGeneral)) &&
      (data.trips.length || sharedStores.slice(1).some(name => data[name].length));
    if (projection.waiting || incomplete) await t.put('syncState', { id: 'waiting/' + tripId, value: projection.waiting || 1 });
    else await t.remove('syncState', 'waiting/' + tripId);
    if (incomplete) return;
    validateGraph(data);
    const assetIds = [...data.files, ...data.covers].map(row => row.id);
    requireValue(new Set(assetIds).size === assetIds.length, 'Identificativo duplicato tra i documenti e la copertina.');
    for (const name of sharedStores) {
      const current = new Map((await forTrip(t, name, tripId)).map(row => [row.id, row]));
      const keep = new Set(data[name].map(row => row.id));
      for (const row of current.values()) {
        if (keep.has(row.id)) continue;
        await t.remove(name, row.id);
        const key = rowKey(name, row.id);
        if (assetStores.includes(name) && !states.get(key)?.row) {
          await t.remove('blobs', row.id);
          await t.remove('syncAssets', row.id);
        }
      }
      for (const row of data[name]) {
        const key = rowKey(name, row.id);
        const old = current.get(row.id);
        const last = await t.get('syncRevisions', key);
        if (!old && await t.get(name, row.id)) throw new Error('Un identificativo è già presente in un altro viaggio.');
        if (assetStores.includes(name) && await t.get(name === 'files' ? 'covers' : 'files', row.id)) {
          throw new Error('Un identificativo è già usato per un altro contenuto binario.');
        }
        let revision = old?.revision ?? row.revision ?? 0;
        if (!old || !equal(fields(old), fields(row)) || old.updatedAt !== row.updatedAt && !equal(last?.heads, states.get(key)?.heads)) {
          if (old || last) revision = Math.max(old?.revision ?? 0, last?.revision ?? 0) + 1;
          await t.put(name, { ...row, revision });
        }
        const heads = states.get(key)?.heads ?? [];
        const savedRevision = key + '/' + revision;
        if (!await t.get('syncRevisions', savedRevision)) await t.put('syncRevisions', { id: savedRevision, heads });
        await t.put('syncRevisions', { id: key, revision, heads });
        if (assetStores.includes(name) && assets.has(row.id)) {
          const asset = assets.get(row.id);
          const previous = await t.get('syncAssets', row.id);
          const localSha = previous?.localSha;
          if (localSha && localSha !== asset.sha) await t.remove('blobs', row.id);
          await t.put('syncAssets', { ...asset, id: row.id, tripId, store: name,
            localSha: localSha === asset.sha ? localSha : undefined, localOnly: previous?.sha === asset.sha && previous.localOnly });
        }
      }
    }
    for (const previous of await t.by('syncConflicts', 'tripId', tripId)) await t.remove('syncConflicts', previous.id);
    for (const [index, conflict] of conflicts.entries()) {
      await t.put('syncConflicts', { ...conflict, id: tripId + '/' + index, tripId });
    }
  }

  async function append(t, binding, tripId, events, savedRows = [], apply = true) {
    if (!events.length) return;
    const operations = await history(t, tripId);
    const heads = projectTrip(operations).states;
    const newFile = event => event.store === 'files' && !event.before && event.after;
    const groups = [events.filter(event => !newFile(event)), ...events.filter(newFile).map(event => [event])];
    const saved = new Map(savedRows.map(row => [row.id, row]));
    let sequence = (await t.get('syncState', 'sequence'))?.value ?? 0;
    for (const group of groups) {
      if (!group.length) continue;
      const op = makeOperation(binding.device, tripId, group.map(event => ({
        ...event, parents: event.parents ?? heads.get(rowKey(event.store, event.id))?.heads ?? []
      })));
      for (const event of op.events) {
        if (event.after && assetStores.includes(event.store) && !event.asset) {
          const asset = await t.get('syncAssets', event.id);
          if (asset) event.asset = { remoteId: asset.remoteId, sha: asset.sha, size: asset.size, mime: asset.mime };
          if (!event.asset && !event.before) {
            const media = await t.get('blobs', event.id);
            if (media) await t.put('syncMedia', { id: uploadMark(op.id, event.id), blob: media.blob });
          }
        }
        const row = saved.get(event.id);
        if (row) await t.put('syncRevisions', { id: rowKey(event.store, row.id) + '/' + (row.revision ?? 0), heads: [op.id] });
      }
      await t.add('syncLog', validateOperation(op));
      await t.add('syncQueue', { id: op.id, tripId, sequence: ++sequence, files: fileIds(op) });
      operations.push(op);
    }
    await t.put('syncState', { id: 'sequence', value: sequence });
    if (apply) await materialize(t, tripId, operations);
  }

  async function stageTrip(t, binding, tripId) {
    const encoder = new TextEncoder();
    let events = [];
    let size = 0;
    for (const store of sharedStores) {
      for (const row of await forTrip(t, store, tripId)) {
        const event = { store, id: row.id, before: null, after: row };
        const bytes = encoder.encode(JSON.stringify(event)).length;
        if (events.length && (size + bytes > 8 * 1024 * 1024 || events.length >= 2000)) {
          await append(t, binding, tripId, events, [], false);
          events = [];
          size = 0;
        }
        size += bytes;
        events.push(event);
      }
    }
    await append(t, binding, tripId, events);
  }

  async function bindArchive(t, value) {
    await migrate(t);
    requireValue(!await state(t), 'Questo archivio è già associato a Google Drive.');
    const initial = !(await t.all('syncState')).some(row => row.id.startsWith('drive-account/'));
    const binding = { id: 'binding', device: newId(), enabled: true, automatic: true, downloads: true, ...value };
    await t.add('syncState', binding);
    await saveAccount(t, binding);
    if (!initial) return;
    for (const row of await t.all('trips')) {
      if (await guestState(t, row.id)) continue;
      await assign(t, row.id, binding.account.id);
      await stageTrip(t, binding, row.id);
    }
  }

  return {
    migrate: () => write(migrate),
    capture(t, binding) {
      const staged = new Map();
      async function note(store, id, after) {
        if (!sharedStores.includes(store)) return;
        const key = rowKey(store, id);
        const prior = staged.get(key);
        const before = prior ? prior.before : await t.get(store, id) ?? null;
        staged.set(key, { store, id, before, after });
      }
      return {
        transaction: {
          ...t,
          async add(store, row) { await note(store, row.id, row); return t.add(store, row); },
          async put(store, row) { await note(store, row.id, row); return t.put(store, row); },
          async remove(store, id) { await note(store, id, null); return t.remove(store, id); },
          async saveDraft(store, base, row) {
            const key = rowKey(store, row.id);
            const previous = await t.get('syncRevisions', key + '/' + (base.revision ?? 0));
            requireValue(previous, 'La revisione della bozza non è più disponibile. La bozza resta aperta.');
            const after = stamp(row);
            staged.set(key, { store, id: row.id, before: base, after, parents: previous.heads });
            return after;
          }
        },
        async commit(importing) {
          await migrate(t);
          const groups = new Map();
          const pending = new Set((await t.get('syncState', 'imports'))?.value ?? []);
          for (const event of staged.values()) {
            if (!event.before && !event.after || equal(fields(event.before), fields(event.after))) continue;
            const tripId = tripOf(event.store, event.after ?? event.before);
            if (importing) { if (binding) pending.add(tripId); continue; }
            if (pending.has(tripId)) {
              if (event.store === 'trips' && !event.after) pending.delete(tripId);
              continue;
            }
            if (!groups.has(tripId)) groups.set(tripId, []);
            groups.get(tripId).push(event);
          }
          await t.put('syncState', { id: 'imports', value: [...pending] });
          for (const [tripId, events] of groups) {
            const guest = await guestState(t, tripId);
            requireValue(!guest || !events.some(event => event.store === 'trips' && !event.after),
              'Solo il proprietario può eliminare il viaggio condiviso.');
            let account = await ownerOf(t, tripId);
            if (!guest && !account && binding && events.some(event => event.store === 'trips' && !event.before && event.after)) {
              account = binding.account.id;
              await assign(t, tripId, account);
            }
            const target = guest?.value ?? (account && (account === binding?.account.id ? binding : await savedAccount(t, account)));
            if (!target) continue;
            const saved = events.filter(event => !event.parents && event.after).map(event => event.after);
            await append(t, target, tripId, events, saved);
          }
        }
      };
    },
    binding: () => read(['syncState'], state),
    ownerOf: trip => read(['syncState'], t => ownerOf(t, trip)),
    async selectAccount(account) {
      await write(async t => {
        await migrate(t);
        const current = await state(t);
        if (current) await saveAccount(t, current);
        const saved = await savedAccount(t, account.id);
        if (saved) await t.put('syncState', { ...saved, account });
        else await t.remove('syncState', 'binding');
        await t.put('syncState', { id: 'directAccount', value: account });
        await t.put('syncState', { id: 'driveMode', value: 'personal' });
      });
      changed();
    },
    guests: () => read(['syncState'], async t => (await guestRows(t)).map(row => row.value)),
    async joinGuest(value) {
      await write(async t => {
        await migrate(t);
        const old = (await guestState(t, value.trip))?.value;
        requireValue(old ? old.root === value.root && (!old.folder || old.folder === value.folder) :
          !await t.get('trips', value.trip) && !(await history(t, value.trip)).length,
          'Il viaggio è già presente in un altro archivio di questo dispositivo.');
        await t.put('syncState', { id: 'guest/' + value.trip, value: { ...value, device: old?.device ?? newId() } });
      });
      changed();
    },
    ownerInvites: () => read(['syncState'], async t => (await t.all('syncState'))
      .filter(row => row.id.startsWith('owner-invite/')).map(row => row.value)),
    async saveOwnerInvite(trip, invite) {
      await write(t => invite ? t.put('syncState', { id: 'owner-invite/' + trip, value: { trip, ...invite } }) :
        t.remove('syncState', 'owner-invite/' + trip));
      changed();
    },
    async refreshOwnerInvites(invites, account) {
      const updated = await write(async t => {
        const incoming = new Map(invites.map(invite => [invite.trip, invite]));
        let modified = false;
        for (const row of await t.all('syncState')) {
          if (!row.id.startsWith('owner-invite/') || await ownerOf(t, row.value.trip) !== account) continue;
          const current = incoming.get(row.value.trip);
          if (!current) { await t.remove('syncState', row.id); modified = true; }
          else if (equal(current, row.value)) incoming.delete(row.value.trip);
        }
        for (const invite of incoming.values()) {
          if (await ownerOf(t, invite.trip) !== account) continue;
          await t.put('syncState', { id: 'owner-invite/' + invite.trip, value: invite });
          modified = true;
        }
        return modified;
      });
      if (updated) changed();
    },
    async bind(value) {
      await write(t => bindArchive(t, value));
      changed();
    },
    access: () => read(['syncState'], async t => ({ mode: (await t.get('syncState', 'driveMode'))?.value === 'local' ? 'local' : 'personal',
      account: (await t.get('syncState', 'directAccount'))?.value })),
    async setMode(mode) {
      requireValue(['personal', 'local'].includes(mode), 'Scegli una modalità di archiviazione valida.');
      await write(t => t.put('syncState', { id: 'driveMode', value: mode }));
      changed();
    },
    update: (value, expected) => write(async t => {
      const binding = await state(t);
      if (expected && (binding?.account.id !== expected.account.id || binding.root !== expected.root)) {
        throw new DOMException('Archivio Drive cambiato.', 'AbortError');
      }
      if (binding) {
        const updated = { ...binding, ...value };
        await t.put('syncState', updated);
        await saveAccount(t, updated);
      }
    }),
    async stats() {
      return read(['syncState', 'syncQueue', 'syncLog', 'syncConflicts', 'syncAssets', 'syncLinks', 'trips', 'files', 'covers', 'blobs'], async t => {
        const binding = await state(t);
        const [queue, conflicts, assets, trips, imports, states, files, covers, blobKeys] = await Promise.all([
          t.all('syncQueue'), t.all('syncConflicts'), t.all('syncAssets'), t.all('trips'), t.get('syncState', 'imports'), t.all('syncState'),
          t.all('files'), t.all('covers'), t.keys('blobs')
        ]);
        const confirmed = new Set(assets.map(asset => asset.id));
        const localFiles = new Set(blobKeys);
        const assignments = Object.fromEntries(states.filter(row => row.id.startsWith('drive-trip/')).map(row => [row.id.slice(11), row.value]));
        const guestAccounts = new Map(states.filter(row => row.id.startsWith('guest/')).map(row => [row.value.trip, row.value.accountId]));
        const pending = new Set();
        const failed = new Set();
        for (const entry of queue) {
          for (const id of entry.files ?? fileIds(await t.get('syncLog', entry.id))) pending.add(id);
          for (const { id } of entry.failures ?? []) if (id) failed.add(id);
        }
        const fileStates = Object.create(null);
        const inTrip = new Map(trips.map(trip => [trip.id, { trip, local: 0, confirmed: 0, pending: 0, missing: 0 }]));
        const missing = [];
        for (const row of files) {
          const doc = inTrip.get(row.tripId);
          if (!doc) continue;
          const local = localFiles.has(row.id);
          fileStates[row.id] = { local, confirmed: confirmed.has(row.id), pending: pending.has(row.id), failed: failed.has(row.id),
            account: guestAccounts.get(row.tripId) ?? assignments[row.tripId], guest: guestAccounts.has(row.tripId) };
          if (local) doc.local++;
          if (confirmed.has(row.id)) {
            doc.confirmed++;
            if (!local) { missing.push(row.id); doc.missing++; }
          }
          else if (pending.has(row.id)) doc.pending++;
        }
        for (const cover of covers) if (confirmed.has(cover.id) && !localFiles.has(cover.id)) {
          missing.push(cover.id);
          const doc = inTrip.get(cover.tripId);
          if (doc) doc.missing++;
        }
        const documents = [...inTrip.values()];
        for (const doc of documents) {
          const link = binding && await t.get('syncLinks', binding.account.id + '/' + binding.root + '/' + doc.trip.id);
          if (link?.confirmed) doc.folder = link.remoteId;
        }
        const selected = states.find(row => row.id === 'directAccount')?.value?.id;
        const lastUploadFailure = queue.filter(row => row.failedAt && selected &&
          (guestAccounts.get(row.tripId) ?? assignments[row.tripId]) === selected)
          .sort((a, b) => b.failedAt - a.failedAt)[0]?.failures?.at(-1)?.diagnostic;
        const waiting = states.filter(row => row.id.startsWith('waiting/') && assignments[row.id.slice(8)] === binding?.account.id)
          .reduce((sum, row) => sum + row.value, 0);
        const missingIds = new Set(missing);
        return { binding, queue, conflicts, missing, trips, documents, assignments, fileStates, lastUploadFailure,
          uncached: assets.filter(asset => !asset.localOnly && missingIds.has(asset.id)), imports: imports?.value ?? [], waiting };
      });
    },
    async acceptImports() {
      await write(async t => {
        const binding = await state(t);
        requireValue(binding, 'Collega prima l’archivio a Google Drive.');
        for (const id of (await t.get('syncState', 'imports'))?.value ?? []) {
          requireValue(!await guestState(t, id) && (!await ownerOf(t, id) || await ownerOf(t, id) === binding.account.id), 'Il viaggio appartiene a un altro archivio.');
          await assign(t, id, binding.account.id);
          await stageTrip(t, binding, id);
        }
        await t.remove('syncState', 'imports');
      });
      changed();
    },
    async lease(owner) {
      return write(async t => {
        const lease = await t.get('syncState', 'lease');
        if (lease && lease.owner !== owner && lease.until > Date.now()) return false;
        await t.put('syncState', { id: 'lease', owner, until: Date.now() + 120_000 });
        return true;
      });
    },
    release: owner => write(async t => {
      if ((await t.get('syncState', 'lease'))?.owner === owner) await t.remove('syncState', 'lease');
    }),
    trip: id => read(['trips'], t => t.get('trips', id)),
    lastTripName: id => read(['syncLog'], async t => projectTrip(await history(t, id)).states.get(rowKey('trips', id))?.original?.name),
    operation: id => read(['syncLog'], t => t.get('syncLog', id)),
    queued: (trip, expectedAccount) => read(['syncQueue', 'syncState'], async t => {
      if (trip) return (await t.by('syncQueue', 'tripId', trip)).sort((a, b) => a.sequence - b.sequence);
      const account = (await state(t))?.account.id;
      const rows = [];
      if (account && (!expectedAccount || account === expectedAccount)) {
        for (const row of await t.all('syncQueue')) if (await ownerOf(t, row.tripId) === account) rows.push(row);
      }
      return rows.sort((a, b) => a.sequence - b.sequence);
    }),
    saveFailure: (id, failures, retryAfter) => transact(['syncQueue'], 'readwrite', async t => {
      const entry = await t.get('syncQueue', id);
      if (!entry) return;
      const attempts = (entry.attempts ?? 0) + 1;
      const delay = Math.min(300_000, 2_000 * 2 ** Math.min(attempts - 1, 8));
      const now = Date.now();
      await t.put('syncQueue', { ...entry, attempts, failures, failedAt: now,
        notBefore: now + (retryAfter || 0), retryAt: now + Math.max(delay, retryAfter || 0) });
    }),
    link: id => read(['syncLinks'], t => t.get('syncLinks', id)),
    reserveLink: (id, remoteId) => transact(['syncLinks'], 'readwrite', async t => {
      const saved = await t.get('syncLinks', id);
      if (saved) return saved.remoteId;
      await t.add('syncLinks', { id, remoteId, confirmed: false });
      return remoteId;
    }),
    saveLink: (id, remoteId, confirmed = false) => write(t => t.put('syncLinks', { id, remoteId, confirmed })),
    saveUploadSession: (id, session) => transact(['syncLinks'], 'readwrite', t => session ?
      t.put('syncLinks', { id, session }) : t.remove('syncLinks', id)),
    missingDocuments: tripId => read(['files', 'blobs'], async t => {
      const local = new Set(await t.keys('blobs'));
      return (await t.by('files', 'tripId', tripId)).filter(file => !local.has(file.id));
    }),
    uncachedFor: tripId => read(['syncAssets', 'blobs'], async t => {
      const local = new Set(await t.keys('blobs'));
      return (await t.all('syncAssets')).filter(asset => asset.tripId === tripId && !asset.localOnly && !local.has(asset.id));
    }),
    async receive(op, queueAck = false, account, sentTo) {
      validateOperation(op, { remote: true });
      const applied = await write(async t => {
        if (account) {
          requireValue(!await guestState(t, op.tripId), 'Il viaggio è associato a un invito Drive.');
          const current = await ownerOf(t, op.tripId);
          if (current && current !== account || !current && await t.get('trips', op.tripId)) {
            throw new Error('Un viaggio con lo stesso identificativo appartiene a un altro archivio locale.');
          }
          if (!current) await assign(t, op.tripId, account);
        }
        const old = await t.get('syncLog', op.id);
        if (old && !queueAck) return false;
        if (queueAck) {
          requireValue(old && await t.get('syncQueue', op.id), 'Operazione locale in attesa non trovata.');
          if (sentTo) {
            const guest = (await guestState(t, op.tripId))?.value;
            const owner = await ownerOf(t, op.tripId);
            const target = guest ?? (owner && await savedAccount(t, owner));
            const targetAccount = guest ? guest.accountId : target?.account.id;
            requireValue(target?.root === sentTo.root && targetAccount === sentTo.account.id,
              'L’operazione appartiene a un altro archivio Drive.');
          }
          for (const event of op.events) {
            const key = uploadMark(op.id, event.id);
            if (event.asset && await t.has('syncMedia', key) && await t.has('blobs', event.id)) {
              const known = await t.get('syncAssets', event.id);
              if (!known?.localSha || known.localSha === event.asset.sha) {
                await t.put('syncAssets', { ...event.asset, id: event.id, tripId: op.tripId, store: event.store,
                  localSha: event.asset.sha, localOnly: known?.sha === event.asset.sha && known.localOnly });
              }
            }
            await t.remove('syncMedia', key);
          }
          await t.remove('syncQueue', op.id);
        }
        await t.put('syncLog', op);
        await materialize(t, op.tripId, await history(t, op.tripId));
        return true;
      });
      if (applied) changed();
      return applied;
    },
    asset: id => read(['syncAssets'], t => t.get('syncAssets', id)),
    media: (opId, id) => read(['syncMedia', 'blobs'], async t => await t.get('syncMedia', uploadMark(opId, id)) ?? await t.get('blobs', id)),
    saveMediaDigest: (opId, id, sha256) => transact(['syncMedia'], 'readwrite', async t => {
      const key = uploadMark(opId, id);
      const captured = await t.get('syncMedia', key);
      if (captured) await t.put('syncMedia', { ...captured, sha256 });
    }),
    async saveDownload(id, asset, blob) {
      await write(async t => {
        const current = await t.get('syncAssets', id);
        requireValue(current?.remoteId === asset.remoteId && current?.sha === asset.sha && await t.get(asset.store, id), 'Il documento è cambiato durante il download.');
        await t.put('blobs', { id, blob });
        await t.put('syncAssets', { ...current, localSha: asset.sha, localOnly: false });
      });
      changed();
    },
    async evict(id) {
      await write(async t => {
        const asset = await t.get('syncAssets', id);
        requireValue(asset, 'La copia su Drive non è ancora confermata.');
        const pending = await t.by('syncQueue', 'tripId', asset.tripId);
        for (const entry of pending) {
          const op = await t.get('syncLog', entry.id);
          requireValue(!op.events.some(event => event.id === id), 'Attendi la sincronizzazione del documento.');
        }
        await t.remove('blobs', id);
        await t.put('syncAssets', { ...asset, localSha: undefined, localOnly: true });
      });
      changed();
    },
    async resolve(conflict, variant) {
      await write(async t => {
        const guest = await guestState(t, conflict.tripId);
        const account = await ownerOf(t, conflict.tripId);
        const binding = guest?.value ?? (account && await savedAccount(t, account));
        requireValue(binding && equal(await t.get('syncConflicts', conflict.id), conflict), 'Il conflitto è cambiato. Aprilo di nuovo.');
        const [store, id] = conflict.key.split('/');
        const projected = projectTrip(await history(t, conflict.tripId));
        const variantValue = conflict.variants[variant]?.value;
        const before = await t.get(store, id) ?? projected.states.get(conflict.key)?.original;
        const events = [];
        if (['$cover', '$day'].includes(conflict.field)) {
          for (const { value } of conflict.variants) if (value.id !== variantValue.id) {
            events.push({ store, id: value.id, before: value, after: null });
          }
        } else if (conflict.field === '$asset') {
          const after = store === 'files' ? stamp({ ...before, sha256: variantValue.sha }) : stamp(before);
          events.push({ store, id, before, after, resolve: [conflict.field], asset: variantValue });
        } else if (conflict.field === '$record' && variantValue === null) {
          events.push({ store, id, before, after: null });
          const cascade = store === 'trips' ? sharedStores.slice(1) : store === 'items' ? ['files'] : [];
          for (const name of cascade) {
            for (const row of projected.data[name]) if (store === 'trips' || row.itemId === id) events.push({ store: name, id: row.id, before: row, after: null });
          }
        } else {
          const after = conflict.field === '$record' ? stamp({ ...variantValue }) : stamp({ ...before, [conflict.field]: variantValue });
          if (variantValue === undefined) delete after[conflict.field];
          events.push({ store, id, before, after, resolve: [conflict.field] });
        }
        requireValue(!guest || !events.some(event => event.store === 'trips' && !event.after), 'Solo il proprietario può eliminare il viaggio condiviso.');
        await append(t, binding, conflict.tripId, events);
      });
      changed();
    }
  };
}
