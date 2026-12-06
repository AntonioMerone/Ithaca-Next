import { requireValue } from '../model.js';
import { config } from './config.js';
import { folderMime, property, quote, validDriveId } from './drive-client.js';
import { validateOperation } from './operations.js';

const marker = 'ithaca-next-' + config.protocol;
export const tags = (kind, extra = {}) => ({ ithaca: marker, kind, ...extra });
const query = values => Object.entries(values).map(([key, value]) => property(key, value)).join(' and ');
const inFolder = id => quote(id) + ' in parents';
const marked = (file, values) => !file.trashed && Object.entries(values).every(([key, value]) => file.appProperties?.[key] === value);
const json = value => new Blob([JSON.stringify(value)], { type: 'application/json' });

export async function digestBlob(blob) {
  const { fingerprint, fingerprintHex } = await import('../zip-write.js');
  const hash = fingerprint();
  for (let offset = 0; offset < blob.size; offset += config.chunk) {
    hash.update(new Uint8Array(await blob.slice(offset, offset + config.chunk).arrayBuffer()));
  }
  return fingerprintHex(hash);
}

export const discover = drive => drive.list(query(tags('archive')) + ' and mimeType=' + quote(folderMime));

export async function verifyRoot(drive, id) {
  requireValue(validDriveId(id), 'Inserisci un identificativo di cartella Drive valido.');
  const folder = await drive.get(id);
  requireValue(folder.mimeType === folderMime && !folder.trashed &&
    (marked(folder, tags('archive')) || !folder.appProperties?.ithaca && folder.name === config.rootName),
  'La cartella scelta non è un archivio ITHACA compatibile.');
  return folder;
}

export function createArchive(drive, storage, root, account) {
  const scope = root ? { archive: root } : {};
  const cachedFolders = new Map();
  const fileTag = (kind, trip, extra = {}) => tags(kind, { ...scope, trip, ...extra });
  const cacheKey = key => account + '/' + (root ?? 'root') + '/' + key;
  async function plannedId(key) {
    const saved = await storage.link(cacheKey(key));
    if (saved) return saved.remoteId;
    const id = await drive.generateId();
    await storage.saveLink(cacheKey(key), id);
    return id;
  }
  async function folder(name, appProperties, key, parent, allowCreate = true) {
    if (cachedFolders.has(key)) return cachedFolders.get(key);
    const search = query(appProperties) + ' and mimeType=' + quote(folderMime) + (parent ? ' and ' + inFolder(parent) : '');
    const matches = await drive.list(search);
    if (matches.length > 1) throw new Error('Più cartelle Drive corrispondono allo stesso archivio o viaggio. Apri Drive e verifica le cartelle prima di riprovare.');
    if (matches.length === 0 && !allowCreate) throw new Error('La cartella del viaggio non è accessibile su Drive. Verifica che non sia nel cestino.');
    const saved = await storage.link(cacheKey(key));
    requireValue(!saved?.confirmed || matches.some(file => file.id === saved.remoteId), 'Una cartella Drive già associata non è accessibile. Controlla il cestino e i permessi.');
    let remote = matches[0];
    if (!remote) remote = await drive.createFolder({ id: await plannedId(key), name, appProperties, ...(parent ? { parents: [parent] } : {}) });
    if (parent && remote.name !== name) remote = await drive.rename(remote.id, name);
    await storage.saveLink(cacheKey(key), remote.id, true);
    cachedFolders.set(key, remote.id);
    return remote.id;
  }
  async function structures(tripId, name) {
    const trip = await folder(name, fileTag('trip', tripId), tripId, root);
    const result = { trip };
    for (const [kind, label] of [['operations', '_sync'], ['documents', 'Documenti'], ['images', 'Immagini']]) {
      result[kind] = await folder(label, fileTag(kind, tripId), tripId + '/' + kind, trip);
    }
    return result;
  }

  return {
    createRoot: () => folder(config.rootName, tags('archive'), 'archive'),
    listOperations: () => drive.list(query(tags('operation', scope))),
    isOperation: file => marked(file, tags('operation', scope)),
    async readOperation(file) {
      requireValue(marked(file, tags('operation', scope)) && file.mimeType === 'application/json' &&
        Number(file.size) > 0 && Number(file.size) <= config.maxOperationBytes, 'Registro Drive con metadati o dimensione non validi.');
      const body = await drive.download(file.id, config.maxOperationBytes);
      requireValue(body.size === Number(file.size), 'Dimensione dell’operazione Drive non corrispondente.');
      const op = validateOperation(JSON.parse(await body.text()), { remote: true });
      requireValue(op.id === file.appProperties.logical && op.tripId === file.appProperties.trip, 'Identificativo dell’operazione Drive non corrispondente.');
      return op;
    },
    async push(op) {
      const trip = await storage.trip(op.tripId);
      const tripEvent = op.events.find(event => event.store === 'trips');
      const name = trip?.name ?? tripEvent?.after?.name ?? tripEvent?.before?.name ?? await storage.lastTripName(op.tripId);
      requireValue(name, 'Il nome del viaggio in attesa non è disponibile.');
      const folders = await structures(op.tripId, name);
      const events = [];
      for (const event of op.events) {
        let next = event;
        if (event.after && ['files', 'covers'].includes(event.store) && !event.asset) {
          const row = event.after;
          let descriptor = await storage.asset(event.id);
          const blob = await storage.media(op.id, event.id);
          if (blob || !descriptor) {
            requireValue(blob && blob.size === row.size && blob.type === row.mime, 'Il contenuto originale di un allegato in attesa non è disponibile.');
            const sha = await digestBlob(blob);
            if (descriptor?.sha !== sha) {
              const parent = folders[event.store === 'covers' || row.mime.startsWith('image/') ? 'images' : 'documents'];
              const appProperties = fileTag('asset', op.tripId, { logical: row.id, sha });
              const existing = await drive.list(query(appProperties) + ' and ' + inFolder(parent));
              requireValue(existing.length <= 1, 'Sono presenti più copie Drive dello stesso allegato.');
              const file = existing[0] ?? await drive.upload({ id: await plannedId('asset/' + row.id + '/' + sha),
                name: row.originalName || row.name || 'Copertina.' + row.mime.split('/')[1], mimeType: row.mime,
                parents: [parent], appProperties }, blob);
              requireValue(Number(file.size) === row.size && file.mimeType === row.mime, 'L’allegato presente su Drive non è compatibile.');
              descriptor = { remoteId: file.id, sha, size: row.size, mime: row.mime };
            }
          }
          const { remoteId, sha, size, mime } = descriptor;
          next = { ...event, asset: { remoteId, sha, size, mime } };
        }
        events.push(next);
      }
      const uploaded = validateOperation({ ...op, events }, { remote: true });
      const blob = json(uploaded);
      requireValue(blob.size <= config.maxOperationBytes, 'L’operazione contiene troppi dati testuali per il protocollo Drive. I dati locali restano disponibili.');
      await drive.upload({ id: await plannedId('op/' + op.id), name: op.id + '.json', mimeType: 'application/json',
        parents: [folders.operations], appProperties: fileTag('operation', op.tripId, { logical: op.id }) }, blob);
      return uploaded;
    },
    async fetchAsset(asset) {
      const file = await drive.get(asset.remoteId);
      requireValue(marked(file, fileTag('asset', asset.tripId, { logical: asset.id, sha: asset.sha })) &&
        file.mimeType === asset.mime && Number(file.size) === asset.size, 'I metadati dell’allegato Drive non corrispondono.');
      const bytes = await drive.download(file.id, asset.size);
      requireValue(bytes.size === asset.size && await digestBlob(bytes) === asset.sha, 'L’impronta dell’allegato Drive non corrisponde.');
      return bytes.slice(0, bytes.size, asset.mime);
    }
  };
}

export async function runProbe(drive, parentId) {
  const tree = tags('probe');
  const folder = parentId ? await drive.get(parentId) : await drive.createFolder({
    id: await drive.generateId(), name: 'ITHACA — Collaudo sintetico', appProperties: tree
  });
  requireValue(marked(folder, tree) && folder.mimeType === folderMime, 'Questa cartella non appartiene a un collaudo sintetico.');
  const tripTag = tags('probe-trip', { probe: folder.id });
  const trip = parentId ? (await drive.list(query(tripTag) + ' and ' + inFolder(folder.id)))[0] : await drive.createFolder({
    id: await drive.generateId(), name: 'Viaggio sintetico', parents: [folder.id], appProperties: tripTag
  });
  requireValue(trip, 'Viaggio sintetico non trovato.');
  for (const [name, blob] of [['prova.json', json({ synthetic: true })], ['prova.txt', new Blob(['Documento di prova Ithaca'], { type: 'text/plain' })]]) {
    const mark = tags('probe-file', { probe: folder.id, logical: name });
    const file = parentId ? (await drive.list(query(mark) + ' and ' + inFolder(trip.id)))[0] : await drive.upload({
      id: await drive.generateId(), name, mimeType: blob.type, parents: [trip.id], appProperties: mark
    }, blob);
    requireValue(file && await digestBlob(await drive.download(file.id, blob.size)) === await digestBlob(blob), 'Lettura della prova Drive non riuscita.');
  }
  return folder.id;
}
