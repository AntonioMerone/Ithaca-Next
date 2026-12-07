import { baseMime, binaryMime, requireValue } from '../model.js';
import { digestBlob } from '../files.js';
import { config } from './config.js';
import { folderMime, property, quote, validDriveId } from './drive-client.js';
import { assetStores, validateOperation } from './operations.js';

const marker = 'ithaca-next-' + config.protocol;
export const tags = (kind, extra = {}) => ({ ithaca: marker, kind, ...extra });
const query = values => Object.entries(values).map(([key, value]) => property(key, value)).join(' and ');
const inFolder = id => quote(id) + ' in parents';
const marked = (file, values) => !file.trashed && Object.entries(values).every(([key, value]) => file.appProperties?.[key] === value);
const json = value => new Blob([JSON.stringify(value)], { type: 'application/json' });
const driveMime = value => {
  const mime = baseMime(value).toLowerCase();
  return mime.startsWith('application/vnd.google-apps.') ? binaryMime : mime;
};

export async function discover(drive) {
  const folders = ' and mimeType=' + quote(folderMime);
  const [markedRoots, namedRoots] = await Promise.all([
    drive.list(query(tags('archive')) + folders), drive.list('name=' + quote(config.rootName) + folders)
  ]);
  const roots = [...markedRoots, ...namedRoots.filter(file => !file.appProperties?.ithaca)];
  return [...new Map(roots.filter(file => file.ownedByMe !== false).map(file => [file.id, file])).values()];
}

export async function verifyRoot(drive, id) {
  requireValue(validDriveId(id), 'Inserisci un identificativo di cartella Drive valido.');
  const folder = await drive.get(id);
  requireValue(folder.mimeType === folderMime && !folder.trashed && folder.ownedByMe !== false &&
    (marked(folder, tags('archive')) || !folder.appProperties?.ithaca && folder.name === config.rootName),
  'La cartella scelta non è un archivio ITHACA compatibile.');
  return folder;
}

export async function verifySharedFolder(drive, id) {
  const folder = await drive.get(id);
  const props = folder.appProperties;
  requireValue(folder.mimeType === folderMime && !folder.trashed && props?.ithaca === marker && props.kind === 'trip' &&
    validDriveId(props.trip) && validDriveId(props.archive) && folder.id !== props.archive &&
    (!folder.parents?.length || folder.parents.includes(props.archive)), 'La cartella non corrisponde a un viaggio Ithaca condiviso.');
  requireValue(folder.capabilities?.canEdit && folder.capabilities?.canAddChildren,
    'Serve il permesso Editor sulla cartella del viaggio dal tuo account Google.');
  return folder;
}

export function createArchive(drive, storage, root, account, sharedFolder, signal) {
  const scope = root ? { archive: root } : {};
  const cachedFolders = new Map();
  if (sharedFolder) cachedFolders.set(sharedFolder.appProperties.trip, sharedFolder);
  const fileTag = (kind, trip, extra = {}) => tags(kind, { ...scope, trip, ...extra });
  const cacheKey = key => account + '/' + (root ?? 'root') + '/' + key;
  async function plannedId(key) {
    const saved = await storage.link(cacheKey(key));
    if (saved) return { id: saved.remoteId, fresh: false };
    const generated = await drive.generateId();
    const id = await storage.reserveLink(cacheKey(key), generated);
    return { id, fresh: id === generated };
  }
  async function upload(plan, metadata, blob, progress) {
    const { id, fresh } = await plannedId(plan);
    const key = cacheKey('upload/' + id);
    return drive.upload({ id, ...metadata }, blob, progress, {
      fresh,
      load: async () => (await storage.link(key))?.session,
      save: session => storage.saveUploadSession(key, session)
    });
  }
  async function folder(name, appProperties, key, parent, rename = true) {
    let remote = cachedFolders.get(key);
    if (!remote) {
      const saved = await storage.link(cacheKey(key));
      if (saved?.confirmed && !sharedFolder) {
        remote = await drive.get(saved.remoteId);
        requireValue(marked(remote, appProperties) && remote.mimeType === folderMime && (!parent || remote.parents?.includes(parent)),
          'Una cartella Drive associata è stata spostata o non è accessibile. Controlla il cestino e i permessi.');
      } else {
        const search = query(appProperties) + ' and mimeType=' + quote(folderMime) + (parent ? ' and ' + inFolder(parent) : '');
        const matches = await drive.list(search);
        requireValue(matches.length <= 1, 'Più cartelle Drive corrispondono allo stesso archivio o viaggio. Apri Drive e verifica le cartelle prima di riprovare.');
        remote = matches[0];
        if (saved?.confirmed) {
          requireValue(!remote || remote.id === saved.remoteId, 'La cartella del viaggio condiviso non corrisponde più.');
          remote ??= await drive.get(saved.remoteId);
          requireValue(marked(remote, appProperties) && remote.mimeType === folderMime && remote.parents?.includes(parent),
            'La cartella del viaggio condiviso non è accessibile.');
        }
        requireValue(!sharedFolder || remote, 'La cartella ' + name + ' non è accessibile. Aprila in Drive e autorizzala con Google Picker, se disponibile.');
        if (!remote) {
          const { id } = await plannedId(key);
          remote = await drive.createFolder({ id, name, appProperties, ...(parent ? { parents: [parent] } : {}) });
        }
        if (!saved?.confirmed) await storage.saveLink(cacheKey(key), remote.id, true);
      }
    }
    if (parent && rename && remote.name !== name) remote = await drive.rename(remote.id, name);
    cachedFolders.set(key, remote);
    return remote.id;
  }
  async function structures(op) {
    requireValue(!sharedFolder || op.tripId === sharedFolder.appProperties.trip, 'Il registro non appartiene al viaggio condiviso.');
    const trip = await storage.trip(op.tripId);
    const tripEvent = op.events.find(event => event.store === 'trips');
    const name = trip?.name ?? tripEvent?.after?.name ?? tripEvent?.before?.name ?? await storage.lastTripName(op.tripId);
    requireValue(name, 'Il nome del viaggio in attesa non è disponibile.');
    const parent = await folder(name, fileTag('trip', op.tripId), op.tripId, root);
    return {
      trip: parent,
      documents: await folder('Documenti', fileTag('documents', op.tripId), op.tripId + '/documents', parent),
      operations: await folder('_sync', fileTag('operations', op.tripId), op.tripId + '/operations', parent)
    };
  }

  async function moveAsset(file, trip, documents) {
    if (file.parents?.includes(documents)) return file;
    const from = file.parents?.[0];
    requireValue(validDriveId(from), 'La cartella originale dell’allegato non è disponibile.');
    const source = await drive.get(from);
    requireValue(marked(source, fileTag('images', trip.appProperties.trip)) && source.parents?.includes(trip.id),
      'Allegato spostato fuori dalle cartelle di Ithaca. Verifica la posizione su Drive.');
    const moved = await drive.move(file.id, from, documents);
    requireValue(moved.id === file.id && moved.parents?.includes(documents), 'Spostamento dell’allegato non confermato da Drive.');
    return moved;
  }

  async function verifyBytes(file, size, sha) {
    requireValue(file.size != null && Number(file.size) === size, 'Dimensione dell’allegato Drive non corrispondente.');
    const checked = file.sha256Checksum || await digestBlob(await drive.download(file.id, size), signal);
    requireValue(checked === sha, 'L’impronta dell’allegato Drive non corrisponde.');
  }

  async function sendAsset(op, event, parent, progress) {
    if (event.before && event.asset && !event.resolve?.includes('$asset')) return event;
    const row = event.after;
    let saved = event.asset;
    if (!saved && event.before) {
      const candidates = new Map();
      for (const id of event.parents) {
        const prior = (await storage.operation(id))?.events.find(entry => entry.store === event.store && entry.id === event.id)?.asset;
        if (prior?.size === row.size && prior.mime === row.mime && (!row.sha256 || prior.sha === row.sha256)) {
          candidates.set(prior.sha, prior);
        }
      }
      if (candidates.size === 1) saved = candidates.values().next().value;
    }
    saved ??= await storage.asset(event.id);
    const media = event.asset ? null : await storage.media(op.id, event.id);
    const blob = media?.blob;
    if (blob) requireValue(blob.size === row.size, 'La dimensione dell’originale locale non corrisponde.');
    const sha = blob ? media.sha256 ?? await digestBlob(blob, signal) : saved?.sha;
    requireValue(sha && (!row.sha256 || row.sha256 === sha), 'Originale locale mancante o impronta del documento non corrispondente.');
    if (blob && !media.sha256) await storage.saveMediaDigest(op.id, row.id, sha);
    const appProperties = fileTag('asset', op.tripId, { logical: row.id, sha });
    const name = row.originalName || row.name || 'Copertina.' + row.mime.split('/')[1];
    let file;
    if (saved?.sha === sha && !sharedFolder) {
      try { file = await drive.get(saved.remoteId); }
      catch (error) { if (error.status !== 404 || !blob) throw error; }
    } else {
      const candidates = await drive.list(query(appProperties) + (sharedFolder ? ' and ' + inFolder(parent) : ''));
      requireValue(candidates.length <= 1, 'Sono presenti più copie Drive dello stesso allegato.');
      file = candidates[0];
    }
    if (event.asset) requireValue(file?.id === event.asset.remoteId, 'Il riferimento al documento su Drive non è più accessibile.');
    if (file) {
      requireValue(marked(file, appProperties) && file.mimeType === driveMime(row.mime), 'I metadati dell’allegato su Drive non corrispondono.');
      await verifyBytes(file, row.size, sha);
      file = await moveAsset(file, cachedFolders.get(op.tripId), parent);
    } else {
      requireValue(blob, 'Il contenuto originale di un allegato in attesa non è disponibile.');
      progress(row, 0, row.size);
      file = await upload('asset/' + row.id + '/' + sha, { name, mimeType: driveMime(row.mime),
        parents: [parent], appProperties }, blob, (sent, total) => progress(row, sent, total));
      await verifyBytes(file, row.size, sha);
    }
    if (event.asset) return event;
    return { ...event, after: event.store === 'files' && !row.sha256 ? { ...row, sha256: sha } : row,
      asset: { remoteId: file.id, sha, size: row.size, mime: row.mime } };
  }

  return {
    createRoot: () => folder(config.rootName, tags('archive'), 'archive'),
    async sharedFolders() {
      const trip = sharedFolder.appProperties.trip;
      const documents = await folder('Documenti', fileTag('documents', trip), trip + '/documents', sharedFolder.id, false);
      const operations = await folder('_sync', fileTag('operations', trip), trip + '/operations', sharedFolder.id, false);
      return { documents, operations };
    },
    async reconcileFolders({ migrateAgain = false } = {}) {
      const trips = await drive.list(query(tags('trip', scope)) + ' and ' + inFolder(root) + ' and mimeType=' + quote(folderMime),
        { includePermissions: true });
      const documents = await drive.list(query(tags('documents', scope)) + ' and mimeType=' + quote(folderMime));
      const byTrip = new Map();
      for (const trip of trips) {
        const id = trip.appProperties.trip;
        requireValue(!byTrip.has(id), 'Più cartelle Drive corrispondono allo stesso viaggio.');
        byTrip.set(id, trip);
      }
      for (const [id, trip] of byTrip) {
        const existing = await storage.link(cacheKey(id));
        requireValue(!existing?.confirmed || existing.remoteId === trip.id, 'La cartella Drive del viaggio non corrisponde a quella associata.');
        await storage.saveLink(cacheKey(id), trip.id, true);
        const found = documents.filter(file => file.appProperties.trip === id && file.parents?.includes(trip.id));
        requireValue(found.length <= 1, 'Più cartelle Documenti appartengono allo stesso viaggio.');
        if (!found.length) continue;
        const target = found[0].id;
        const layout = cacheKey(id + '/layout');
        if (!migrateAgain && (await storage.link(layout))?.remoteId === target) continue;
        const legacy = await drive.list(query(fileTag('images', id)) + ' and ' + inFolder(trip.id));
        for (const source of legacy) {
          for (const file of await drive.list(query(fileTag('asset', id)) + ' and ' + inFolder(source.id))) await moveAsset(file, trip, target);
        }
        await storage.saveLink(layout, target, true);
      }
      return trips;
    },
    async listOperations() {
      if (!sharedFolder) return drive.list(query(tags('operation', scope)));
      const { operations } = await this.sharedFolders();
      return drive.list(query(fileTag('operation', sharedFolder.appProperties.trip)) + ' and ' + inFolder(operations));
    },
    isOperation: file => marked(file, tags('operation', scope)),
    async readOperation(file) {
      drive.remember?.(file);
      if (sharedFolder) {
        const { operations } = await this.sharedFolders();
        requireValue(file.parents?.includes(operations) && file.appProperties?.trip === sharedFolder.appProperties.trip,
          'Il registro non appartiene al viaggio condiviso.');
      }
      requireValue(marked(file, tags('operation', scope)) && file.mimeType === 'application/json' &&
        Number(file.size) > 0 && Number(file.size) <= config.maxOperationBytes, 'Registro Drive con metadati o dimensione non validi.');
      const body = await drive.download(file.id, config.maxOperationBytes);
      requireValue(body.size === Number(file.size), 'Dimensione dell’operazione Drive non corrispondente.');
      const op = validateOperation(JSON.parse(await body.text()), { remote: true });
      requireValue(op.id === file.appProperties.logical && op.tripId === file.appProperties.trip, 'Identificativo dell’operazione Drive non corrispondente.');
      return op;
    },
    async push(op, progress = () => {}) {
      const folders = await structures(op);
      const events = [];
      const failures = [];
      for (const event of op.events) {
        if (!event.after || !assetStores.includes(event.store)) {
          events.push(event);
          continue;
        }
        try { events.push(await sendAsset(op, event, folders.documents, progress)); }
        catch (error) {
          if (signal?.aborted || error.name === 'AbortError' || error.status === 401) throw error;
          failures.push({ id: event.id, name: event.after.name ?? 'Copertina', error });
          progress(event.after, null);
        }
      }
      if (failures.length) throw Object.assign(new Error(failures[0].error.message), { failures });
      const uploaded = validateOperation({ ...op, events }, { remote: true });
      const blob = json(uploaded);
      requireValue(blob.size <= config.maxOperationBytes, 'L’operazione contiene troppi dati testuali per il protocollo Drive. I dati locali restano disponibili.');
      const file = await upload('op/' + op.id, { name: op.id + '.json', mimeType: 'application/json',
        parents: [folders.operations], appProperties: fileTag('operation', op.tripId, { logical: op.id }) }, blob);
      await verifyBytes(file, blob.size, await digestBlob(blob, signal));
      return uploaded;
    },
    async fetchAsset(asset) {
      let file;
      if (sharedFolder) {
        const { documents } = await this.sharedFolders();
        const candidates = await drive.list(query(fileTag('asset', asset.tripId, { logical: asset.id, sha: asset.sha })) + ' and ' + inFolder(documents));
        file = candidates.find(entry => entry.id === asset.remoteId);
        requireValue(file, 'L’originale non è accessibile nella cartella Documenti del viaggio condiviso.');
      } else file = await drive.get(asset.remoteId);
      requireValue(marked(file, fileTag('asset', asset.tripId, { logical: asset.id, sha: asset.sha })) &&
        file.mimeType === driveMime(asset.mime) && file.size != null && Number(file.size) === asset.size, 'I metadati dell’allegato Drive non corrispondono.');
      const bytes = await drive.download(file.id, asset.size);
      requireValue(bytes.size === asset.size && await digestBlob(bytes, signal) === asset.sha, 'L’impronta dell’allegato Drive non corrisponde.');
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
  async function child(kind, name, parent) {
    const appProperties = tags(kind, { probe: folder.id });
    if (!parentId) return drive.createFolder({ id: await drive.generateId(), name, parents: [parent], appProperties });
    const matches = await drive.list(query(appProperties) + ' and ' + inFolder(parent));
    requireValue(matches.length === 1 && matches[0].mimeType === folderMime, 'Cartella di prova mancante o duplicata: ' + name + '.');
    return matches[0];
  }
  const trip = await child('probe-trip', 'Viaggio sintetico', folder.id);
  const documents = await child('probe-documents', 'Documenti', trip.id);
  const operations = await child('probe-operations', '_sync', trip.id);
  const examples = [
    [operations, 'prova.json', json({ synthetic: true })],
    [documents, 'prova.txt', new Blob(['Documento di prova Ithaca'], { type: 'text/plain' })],
    [documents, 'prova.csv', new Blob(['viaggio,stato\nIthaca,prova\n'], { type: 'text/csv' })],
    [documents, 'originale', new Blob([new Uint8Array([0, 3, 5, 255])], { type: binaryMime })]
  ];
  const files = [];
  for (const [parent, name, blob] of examples) {
    const appProperties = tags('probe-file', { probe: folder.id, logical: name });
    const matches = parentId ? await drive.list(query(appProperties) + ' and ' + inFolder(parent.id)) : [await drive.upload({
      id: await drive.generateId(), name, mimeType: blob.type, parents: [parent.id], appProperties
    }, blob)];
    const sha = await digestBlob(blob);
    requireValue(matches.length === 1 && await digestBlob(await drive.download(matches[0].id, blob.size)) === sha,
      'Originale sintetico mancante, duplicato o con impronta diversa: ' + name + '.');
    files.push({ name, id: matches[0].id, sha });
  }
  return { root: folder.id, trip: trip.id, documents: documents.id, operations: operations.id, files };
}
