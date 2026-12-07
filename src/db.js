import { recordStores, validateRecord, validateGraph, requireValue, record, stamp, generalCategory, palette, bySort, newItem } from './model.js';
import { syncStores, createSyncStorage } from './sync/storage.js';

export const databaseName = 'ithaca-next';
export const schemaVersion = 3;
const stores = [...recordStores, 'blobs', 'meta', ...syncStores];
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ithaca-next:data') : null;
const subscribers = new Set();
channel?.addEventListener('message', () => subscribers.forEach(fn => fn()));
export function subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); }

export function storageMessage(error) {
  if (error?.name === 'QuotaExceededError') return 'Spazio insufficiente per salvare. I dati già salvati sono al sicuro.';
  if (error instanceof RangeError) return 'Memoria insufficiente per completare l’operazione. Riprova dopo aver liberato memoria sul dispositivo.';
  if (error?.name === 'NotReadableError') return 'Il browser non riesce a leggere il file. Verifica che sia disponibile sul dispositivo e riprova.';
  if (error?.name === 'AbortError') return 'Operazione interrotta. Le modifiche di questa operazione non sono state salvate.';
  if (error?.name === 'VersionError') return 'L’archivio richiede una versione più recente di Ithaca Next.';
  return error?.message || 'Operazione di archiviazione non riuscita.';
}

export function upgradeSchema(db, tx, oldVersion, newVersion = schemaVersion) {
  if (oldVersion < 1) {
    for (const name of ['trips', 'categories', 'items', 'notes', 'days', 'files', 'blobs', 'meta']) {
      const store = db.createObjectStore(name, { keyPath: 'id' });
      if (['categories', 'items', 'notes', 'days', 'files'].includes(name)) store.createIndex('tripId', 'tripId');
      if (name === 'items') store.createIndex('categoryId', 'categoryId');
      if (name === 'days') store.createIndex('byDate', ['tripId', 'date'], { unique: true });
      if (name === 'files') store.createIndex('itemId', 'itemId');
    }
  }
  if (oldVersion < 2 && newVersion >= 2) {
    const covers = db.createObjectStore('covers', { keyPath: 'id' });
    covers.createIndex('tripId', 'tripId', { unique: true });
    const suggestions = db.createObjectStore('suggestions', { keyPath: 'id' });
    suggestions.createIndex('key', 'key', { unique: true });
  }
  if (oldVersion < 3 && newVersion >= 3) {
    for (const name of syncStores) {
      const store = db.createObjectStore(name, { keyPath: 'id' });
      if (['syncLog', 'syncQueue', 'syncConflicts'].includes(name)) store.createIndex('tripId', 'tripId');
    }
  }
}

export function openDatabase({ blocked, upgrading, versionChanged } = {}) {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB non è disponibile in questo browser.')); return; }
    const request = indexedDB.open(databaseName, schemaVersion);
    request.onupgradeneeded = event => {
      upgrading?.(event.oldVersion, event.newVersion);
      upgradeSchema(request.result, request.transaction, event.oldVersion, event.newVersion);
    };
    request.onblocked = () => blocked?.();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); versionChanged?.(); };
      resolve(db);
    };
  });
}

const request = operation => new Promise((resolve, reject) => {
  operation.onsuccess = () => resolve(operation.result);
  operation.onerror = () => reject(operation.error);
});

export function createRepository(db) {
  async function transact(names, mode, action) {
    const tx = db.transaction(names, mode);
    let firstError;
    const completion = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = event => { firstError ??= event.target.error; };
      tx.onabort = () => reject(firstError ?? tx.error ?? new DOMException('Transazione interrotta', 'AbortError'));
    });
    completion.catch(() => {});
    const store = name => tx.objectStore(name);
    const api = {
      get: (name, id) => request(store(name).get(id)),
      has: async (name, id) => (await request(store(name).getKey(id))) !== undefined,
      all: name => request(store(name).getAll()),
      keys: name => request(store(name).getAllKeys()),
      by: (name, idx, key) => request(store(name).index(idx).getAll(key)),
      add: (name, row) => request(store(name).add(row)),
      put: (name, row) => request(store(name).put(row)),
      remove: (name, id) => request(store(name).delete(id))
    };
    try {
      const result = await action(api);
      await completion;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* transaction already finished */ }
      await completion.catch(() => {});
      throw firstError ?? error;
    }
  }

  const notify = (local = false) => channel?.postMessage({ local });
  const localChanges = new Set();
  const sync = createSyncStorage(transact, stores, () => { notify(); subscribers.forEach(fn => fn()); });
  const write = async (action, { importing = false } = {}) => {
    const result = await transact(stores, 'readwrite', async t => {
      const binding = await t.get('syncState', 'binding');
      if (!binding && !(await t.all('syncState')).some(row => row.id.startsWith('guest/') || row.id.startsWith('drive-account/'))) return action(t);
      const journal = sync.capture(t, binding);
      const result = await action(journal.transaction);
      await journal.commit(importing);
      return result;
    });
    notify(true);
    localChanges.forEach(fn => fn());
    return result;
  };
  const validate = (name, data) => validateRecord(name, data);
  async function own(t, name, id, tripId) {
    const row = id ? await t.get(name, id) : null;
    requireValue(row && (name === 'trips' || row.tripId === tripId), 'Il contenuto non è più disponibile.');
    return row;
  }
  async function save(t, name, row, creating, base) {
    if (creating) {
      await t.add(name, validate(name, row));
      return row;
    }
    const old = await t.get(name, row.id);
    if ((!old || (old.revision ?? 0) !== (row.revision ?? 0)) && t.saveDraft && base) return t.saveDraft(name, base, row);
    requireValue(old && (name === 'trips' || old.tripId === row.tripId) && (old.revision ?? 0) === (row.revision ?? 0),
      'Il contenuto è cambiato in un’altra scheda. Riaprilo prima di salvarlo.');
    const next = stamp(row);
    await t.put(name, validate(name, next));
    return next;
  }
  async function general(t, tripId) {
    const categories = await t.by('categories', 'tripId', tripId);
    const result = categories.find(c => c.isGeneral);
    requireValue(result, 'La categoria Generale non è disponibile.');
    return result;
  }
  async function addFiles(t, tripId, itemId, files, label = null) {
    for (const prepared of files) {
      const { blob, name, mime, sha256 } = prepared;
      const file = record({ tripId, itemId, name: name.trim() ? name : 'Documento', originalName: name,
        mime, size: blob.size, label, ...(sha256 ? { sha256 } : {}) });
      await t.add('files', validate('files', file));
      await t.add('blobs', { id: file.id, blob });
    }
  }
  async function removeAsset(t, name, id) {
    await t.remove(name, id);
    await t.remove('blobs', id);
  }

  return {
    sync,
    onLocalChange(fn) {
      const remoteChange = event => { if (event.data?.local) fn(); };
      localChanges.add(fn);
      channel?.addEventListener('message', remoteChange);
      return () => { localChanges.delete(fn); channel?.removeEventListener('message', remoteChange); };
    },
    async snapshot(includeBlobs = false) {
      const names = includeBlobs ? [...recordStores, 'blobs'] : recordStores;
      return transact(names, 'readonly', async t => Object.fromEntries(await Promise.all(names.map(async name => [name, await t.all(name)]))));
    },
    getBlob: id => transact(['blobs'], 'readonly', async t => (await t.get('blobs', id))?.blob),
    localAssetBytes: () => transact(['blobs'], 'readonly', async t => (await t.all('blobs')).reduce((size, row) => size + row.blob.size, 0)),
    createTrip: fields => write(async t => {
      const rotation = (await t.get('meta', 'rotation'))?.value ?? (await t.all('trips')).length;
      const trip = record({ ...fields, color: Object.keys(palette)[rotation % Object.keys(palette).length] });
      await save(t, 'trips', trip, true);
      await t.add('categories', generalCategory(trip.id));
      await t.put('meta', { id: 'rotation', value: rotation + 1 });
      return trip;
    }),
    updateTrip: (trip, cover, base) => write(async t => {
      await save(t, 'trips', trip, false, base);
      if (cover === undefined) return;
      const [old] = await t.by('covers', 'tripId', trip.id);
      if (old) await removeAsset(t, 'covers', old.id);
      if (cover) {
        const row = record({ tripId: trip.id, mime: cover.type, size: cover.size });
        await t.add('covers', validate('covers', row));
        await t.add('blobs', { id: row.id, blob: cover });
      }
    }),
    deleteTrip: id => write(async t => {
      await own(t, 'trips', id);
      for (const name of ['categories', 'items', 'notes', 'days', 'files', 'covers']) {
        for (const row of await t.by(name, 'tripId', id)) {
          if (name === 'files' || name === 'covers') await removeAsset(t, name, row.id);
          else await t.remove(name, row.id);
        }
      }
      await t.remove('trips', id);
    }),
    saveCategory: (row, creating, base) => write(async t => {
      await own(t, 'trips', row.tripId);
      if (creating) row = { ...row, order: nextOrder(await t.by('categories', 'tripId', row.tripId)) };
      return save(t, 'categories', row, creating, base);
    }),
    deleteCategory: (tripId, id) => write(async t => {
      const category = await own(t, 'categories', id, tripId);
      requireValue(!category.isGeneral, 'La categoria Generale è necessaria.');
      const target = await general(t, tripId);
      let order = nextOrder(await t.by('items', 'categoryId', target.id));
      for (const row of (await t.by('items', 'categoryId', id)).sort(bySort)) {
        await t.put('items', stamp({ ...row, categoryId: target.id, order: order++ }));
      }
      await t.remove('categories', id);
    }),
    reorder: (name, tripId, id, delta) => write(async t => {
      requireValue(['items', 'categories'].includes(name), 'Elenco non valido.');
      const row = await own(t, name, id, tripId);
      const key = name === 'items' ? 'categoryId' : 'tripId';
      const siblings = (await t.by(name, key, row[key])).sort(bySort);
      const from = siblings.findIndex(item => item.id === id);
      const to = from + delta;
      if (to < 0 || to >= siblings.length) return;
      [siblings[from], siblings[to]] = [siblings[to], siblings[from]];
      for (const [order, item] of siblings.entries()) {
        if (item.order !== order) await t.put(name, stamp({ ...item, order }));
      }
    }),
    saveItem: (row, { creating = false, files = [], noteId, noteRevision, category, base } = {}) => write(async t => {
      await own(t, 'trips', row.tripId);
      if (noteId) {
        const source = await own(t, 'notes', noteId, row.tripId);
        requireValue((source.revision ?? 0) === noteRevision, 'L’appunto è cambiato. Riaprilo per convertirlo.');
      }
      if (category) {
        requireValue(category.tripId === row.tripId && category.id === row.categoryId, 'Categoria non valida.');
        await save(t, 'categories', { ...category, order: nextOrder(await t.by('categories', 'tripId', row.tripId)) }, true);
      } else {
        await own(t, 'categories', row.categoryId, row.tripId);
      }
      if (row.legacyDayId) await own(t, 'days', row.legacyDayId, row.tripId);
      const old = creating ? null : await t.get('items', row.id);
      if (!old || old.categoryId !== row.categoryId) row = { ...row, order: nextOrder(await t.by('items', 'categoryId', row.categoryId)) };
      const saved = await save(t, 'items', row, creating, base);
      await addFiles(t, saved.tripId, saved.id, files);
      if (noteId) await t.remove('notes', noteId);
      return saved;
    }),
    quickItem: (tripId, categoryId, title) => write(async t => {
      const category = await own(t, 'categories', categoryId, tripId);
      await own(t, 'trips', tripId);
      const item = newItem(tripId, category.id, { title, order: nextOrder(await t.by('items', 'categoryId', category.id)) });
      return save(t, 'items', item, true);
    }),
    deleteItem: (tripId, id) => write(async t => {
      await own(t, 'items', id, tripId);
      for (const file of await t.by('files', 'itemId', id)) await removeAsset(t, 'files', file.id);
      await t.remove('items', id);
    }),
    saveNote: (row, creating, base) => write(async t => { await own(t, 'trips', row.tripId); return save(t, 'notes', row, creating, base); }),
    deleteNote: (tripId, id) => write(async t => { await own(t, 'notes', id, tripId); await t.remove('notes', id); }),
    saveDay: (row, creating, base) => write(async t => { await own(t, 'trips', row.tripId); return save(t, 'days', row, creating, base); }),
    addFiles: (tripId, itemId, files, label) => write(async t => {
      await own(t, 'trips', tripId);
      if (itemId) await own(t, 'items', itemId, tripId);
      await addFiles(t, tripId, itemId, files, label);
    }),
    updateFile: (file, base) => write(async t => {
      if (file.itemId) await own(t, 'items', file.itemId, file.tripId);
      await save(t, 'files', file, false, base);
    }),
    deleteFile: (tripId, id) => write(async t => { await own(t, 'files', id, tripId); await removeAsset(t, 'files', id); }),
    putSuggestion: row => write(async t => {
      const [existing] = await t.by('suggestions', 'key', row.key);
      await t.put('suggestions', validate('suggestions', existing ? stamp({ ...existing, ...row, id: existing.id }) : record(row)));
    }),
    async importRecords(records, blobs) {
      validateGraph(records);
      const assets = [...records.files, ...records.covers];
      requireValue(new Set(assets.map(row => row.id)).size === assets.length && blobs.size === assets.length &&
        assets.every(row => blobs.get(row.id)?.size === row.size && blobs.get(row.id)?.type === row.mime), 'Contenuto dei file incompleto o incoerente.');
      await write(async t => {
        for (const name of recordStores) {
          for (const row of records[name]) {
            if (name === 'suggestions' && (await t.by(name, 'key', row.key)).length) continue;
            await t.add(name, row);
          }
        }
        for (const [id, blob] of blobs) await t.add('blobs', { id, blob });
      }, { importing: true });
    }
  };
}

function nextOrder(rows) { return rows.reduce((highest, row) => Math.max(highest, row.order), -1) + 1; }
