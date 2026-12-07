import { recordStores, validateGraph, limits, requireValue, newId, inspectFile, validSha256 } from './model.js';
import { inspectZip, extractEntry } from './zip-index.js';
import { fingerprint, fingerprintHex, fitsSingleZip, manifestMax, zipWriter } from './zip-write.js';

const kind = 'ithaca-next-backup';
const extensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };
const blobPath = (row, store) => store + '/' + row.id + '.' + (extensions[row.mime] ?? 'bin');
const jsonBlob = value => new Blob([JSON.stringify(value)], { type: 'application/json' });
const partMax = 64 * 1024 * 1024;
const partsMax = 10_000;

function describeAssets(records) {
  const list = [...records.files.map(row => ['files', row]), ...records.covers.map(row => ['covers', row])];
  requireValue(new Set(list.map(([, row]) => row.id)).size === list.length, 'Identificativo di file o copertina duplicato.');
  return list.map(([store, row]) => ({ path: blobPath(row, store), size: row.size, row, cover: store === 'covers' }));
}

export function prepareBackup(snapshot, tripId) {
  const records = {};
  for (const store of recordStores) {
    records[store] = tripId ? snapshot[store].filter(row => store === 'trips' ? row.id === tripId : row.tripId === tripId) : snapshot[store];
  }
  requireValue(!tripId || records.trips.length === 1, 'Viaggio non disponibile.');
  validateGraph(records);
  const data = jsonBlob(records);
  requireValue(data.size <= limits.json, 'I dati superano la dimensione massima del backup.');
  const blobs = new Map(snapshot.blobs.map(row => [row.id, row.blob]));
  const assets = describeAssets(records).map(asset => {
    const blob = blobs.get(asset.row.id);
    requireValue(blob?.size === asset.size, 'File mancante o illeggibile: ' + (asset.row.name ?? asset.path) + '.');
    return { ...asset, blob };
  });
  const manifest = { tipo: kind, esportatoIl: new Date().toISOString(),
    ambito: tripId ? 'viaggio' : 'completo',
    contenuti: { viaggi: records.trips.length, informazioni: records.items.length, allegati: records.files.length } };
  return { data, assets, manifest, single: fitsSingleZip(data, assets) };
}

function byteProgress(progress, total) {
  let written = 0;
  return size => {
    written += size;
    progress('Creazione archivio', total ? 0.97 * written / total : 0);
  };
}

async function writeManifest(writer, manifest) {
  const blob = jsonBlob(manifest);
  requireValue(blob.size <= manifestMax, 'Il manifest del backup è troppo grande.');
  await writer.add('manifest.json', blob);
}

async function checkAsset(asset) {
  requireValue(!asset.cover || await inspectFile(asset.blob, asset.row.mime), 'Copertina illeggibile: ' + asset.path + '.');
}

const checkDigest = (row, digest) => requireValue(!row.sha256 || row.sha256 === digest, 'Impronta del documento originale non corrispondente.');

export async function writeSingleBackup(backup, progress = () => {}) {
  requireValue(backup.single, 'L’archivio richiede l’esportazione in più parti.');
  const { data, assets, manifest } = backup;
  const update = byteProgress(progress, data.size + assets.reduce((sum, asset) => sum + asset.size, 0));
  const writer = zipWriter();
  const impronte = { 'data.json': await writer.add('data.json', data, update) };
  for (const asset of assets) {
    await checkAsset(asset);
    impronte[asset.path] = await writer.add(asset.path, asset.blob, update);
    checkDigest(asset.row, impronte[asset.path]);
  }
  await writeManifest(writer, { ...manifest, versione: 1, impronte });
  const zip = writer.finish();
  progress('Archivio pronto', 1);
  return zip;
}

export const exportBackup = (snapshot, tripId, progress) => writeSingleBackup(prepareBackup(snapshot, tripId), progress);

function partition(assets, capacity, max = partsMax - 1) {
  const groups = [];
  let remaining = 0;
  let group;
  for (const asset of assets) {
    let offset = 0;
    do {
      if (!remaining || group.length === limits.entries - 1) {
        requireValue(groups.length < max, 'Parti del backup mancanti o oltre il limite di sicurezza.');
        groups.push(group = []);
        remaining = capacity;
      }
      const size = Math.min(remaining, asset.size - offset);
      group.push({ asset, path: 'parts/' + asset.path + '/' + offset, offset, size });
      offset += size;
      remaining -= size;
    } while (offset < asset.size);
  }
  return groups;
}

async function hashData(blob) {
  const hash = fingerprint();
  for (let offset = 0; offset < blob.size; offset += 262_144) {
    hash.update(new Uint8Array(await blob.slice(offset, offset + 262_144).arrayBuffer()));
  }
  return fingerprintHex(hash);
}

export function splitBackup(backup, capacity = partMax) {
  requireValue(Number.isInteger(capacity) && capacity >= 262_144 && capacity <= partMax, 'Dimensione delle parti non valida.');
  const groups = partition(backup.assets, capacity);
  const setId = newId();
  const count = groups.length + 1;
  let dataHash;
  return {
    count, setId,
    async write(number, progress = () => {}) {
      requireValue(Number.isInteger(number) && number >= 1 && number <= count, 'Parte del backup non valida.');
      const writer = zipWriter();
      const manifest = { tipo: kind, versione: 2, id: setId, numero: number, totale: count, capacita: capacity, impronte: {} };
      if (number === 1) {
        Object.assign(manifest, backup.manifest);
        dataHash = await writer.add('data.json', backup.data, byteProgress(progress, backup.data.size));
        manifest.impronte['data.json'] = dataHash;
      } else {
        const group = groups[number - 2];
        const update = byteProgress(progress, group.reduce((sum, piece) => sum + piece.size, 0));
        for (const { asset, path, offset, size } of group) {
          if (!offset) {
            await checkAsset(asset);
            if (asset.row.sha256 && size !== asset.size) checkDigest(asset.row, await hashData(asset.blob));
          }
          manifest.impronte[path] = await writer.add(path, asset.blob.slice(offset, offset + size), update);
          if (size === asset.size) checkDigest(asset.row, manifest.impronte[path]);
        }
      }
      dataHash ??= await hashData(backup.data);
      manifest.dati = dataHash;
      await writeManifest(writer, manifest);
      const result = writer.finish();
      progress('Archivio pronto', 1);
      return result;
    }
  };
}

async function openZip(file) {
  const entries = await inspectZip(file);
  const blob = await extractEntry(file, entries.get('manifest.json'), 'application/json');
  const manifest = JSON.parse(await blob.text());
  requireValue(manifest?.tipo === kind && [1, 2].includes(manifest.versione) &&
    manifest.impronte && !Array.isArray(manifest.impronte) && typeof manifest.impronte === 'object',
  'Formato o versione del backup non riconosciuti.');
  return { file, entries, manifest };
}

async function verified({ file, entries, manifest }, path, mime, size, stored = false, onBytes = () => {}) {
  const entry = entries.get(path);
  requireValue(entry && Object.hasOwn(manifest.impronte, path) && validSha256(manifest.impronte[path]), 'File non presente nell’archivio: ' + path + '.');
  requireValue((size == null || entry.size === size) && (!stored || entry.method === 0), 'Dimensione o compressione inattesa: ' + path + '.');
  const digest = fingerprint();
  const bytes = await extractEntry(file, entry, mime, chunk => { digest.update(chunk); onBytes(chunk.length); });
  requireValue(fingerprintHex(digest) === manifest.impronte[path], 'Il contenuto del backup è alterato: ' + path + '.');
  return bytes;
}

function expectedEntries(zip, count) {
  requireValue(zip.entries.size === count + 1 && Object.keys(zip.manifest.impronte).length === count, 'Il backup contiene file inattesi.');
}

async function readRecords(zip) {
  const { manifest } = zip;
  requireValue(['viaggio', 'completo'].includes(manifest.ambito) && typeof manifest.esportatoIl === 'string' &&
    Number.isFinite(Date.parse(manifest.esportatoIl)), 'Manifest del backup non valido.');
  const raw = JSON.parse(await (await verified(zip, 'data.json', 'application/json')).text());
  validateGraph(raw);
  requireValue(raw.trips.length === manifest.contenuti?.viaggi && raw.items.length === manifest.contenuti?.informazioni &&
    raw.files.length === manifest.contenuti?.allegati && (manifest.ambito !== 'viaggio' || raw.trips.length === 1), 'Manifest non coerente con i dati.');
  return raw;
}

async function readSingle(zip, progress) {
  const raw = await readRecords(zip);
  const assets = describeAssets(raw);
  expectedEntries(zip, assets.length + 1);
  const blobs = new Map();
  const total = assets.reduce((sum, asset) => sum + asset.size, 0);
  let checked = 0;
  for (const { row, path, size, cover } of assets) {
    const blob = await verified(zip, path, row.mime, size, false, amount => {
      checked += amount;
      progress('Verifica dei file', total ? checked / total : 1);
    });
    requireValue(!cover || await inspectFile(blob, row.mime), 'Copertina non valida.');
    checkDigest(row, zip.manifest.impronte[path]);
    blobs.set(row.id, blob);
  }
  return { ...remapBackup(raw, blobs), report: { version: 1, type: 'ZIP Ithaca Next', issues: [] } };
}

async function readParts(zips, progress) {
  const first = zips.find(zip => zip.manifest.numero === 1);
  requireValue(first, 'Seleziona anche la prima parte del backup.');
  const { id, totale, capacita, dati } = first.manifest;
  requireValue(totale === zips.length, 'Seleziona tutte le parti del backup in un’unica operazione.');
  requireValue(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(id) && Number.isInteger(capacita) &&
    capacita >= 262_144 && capacita <= partMax && validSha256(dati), 'Indice del backup in parti non valido.');
  const indexed = new Map();
  for (const zip of zips) {
    const m = zip.manifest;
    requireValue(m.versione === 2 && m.id === id && m.totale === totale && m.capacita === capacita && m.dati === dati &&
      Number.isInteger(m.numero) && m.numero >= 1 && m.numero <= totale && !indexed.has(m.numero), 'Parti duplicate o appartenenti a backup diversi.');
    indexed.set(m.numero, zip);
  }
  const root = await openZip(first.file);
  expectedEntries(root, 1);
  requireValue(root.manifest.impronte['data.json'] === dati, 'Impronta dei dati non coerente con le parti.');
  const raw = await readRecords(root);
  const assets = describeAssets(raw);
  const groups = partition(assets, capacita, zips.length - 1);
  requireValue(groups.length + 1 === zips.length, 'Indice e parti del backup non coincidono.');
  const chunks = new Map();
  for (const [idx, group] of groups.entries()) {
    const zip = await openZip(indexed.get(idx + 2).file);
    expectedEntries(zip, group.length);
    for (const { asset, path, size } of group) {
      const blob = await verified(zip, path, asset.row.mime, size, true);
      if (!chunks.has(asset.row.id)) chunks.set(asset.row.id, []);
      chunks.get(asset.row.id).push(blob);
    }
    progress('Verifica delle parti', (idx + 1) / groups.length);
  }
  const blobs = new Map();
  for (const { row, cover } of assets) {
    const pieces = chunks.get(row.id);
    requireValue(pieces?.length, 'Documento mancante nel backup.');
    const blob = pieces.length === 1 ? pieces[0] : new Blob(pieces, { type: row.mime });
    requireValue(blob.size === row.size && (!cover || await inspectFile(blob, row.mime)), 'Documento o copertina non validi.');
    if (row.sha256) checkDigest(row, await hashData(blob));
    blobs.set(row.id, blob);
  }
  return { ...remapBackup(raw, blobs), report: { version: 2, type: 'ZIP Ithaca Next in più parti', issues: [] } };
}

export async function readBackup(input, progress = () => {}) {
  const files = Array.isArray(input) ? input : [input];
  requireValue(files.length > 0 && files.length <= partsMax, 'Numero di archivi non valido.');
  progress('Verifica dell’archivio', 0);
  const zips = [];
  for (const file of files) {
    const zip = await openZip(file);
    if (files.length === 1 && zip.manifest.versione === 1) return readSingle(zip, progress);
    const { versione, id, numero, totale, capacita, dati } = zip.manifest;
    requireValue(versione === 2, 'Importa i backup ZIP singoli uno alla volta.');
    requireValue(file.size <= partMax + manifestMax + 5_000_000, 'Dimensione anomala per una parte del backup.');
    zips.push({ file, manifest: { versione, id, numero, totale, capacita, dati } });
  }
  return readParts(zips, progress);
}

export function remapBackup(source, sourceBlobs) {
  const ids = Object.fromEntries(recordStores.map(store => [store, new Map(source[store].map(row => [row.id, newId()]))]));
  const records = {};
  const blobs = new Map();
  for (const store of recordStores) {
    records[store] = source[store].map(row => {
      const mapped = { ...row, id: ids[store].get(row.id), revision: 0 };
      if (row.tripId) mapped.tripId = ids.trips.get(row.tripId);
      if (row.categoryId) mapped.categoryId = ids.categories.get(row.categoryId);
      if (row.itemId) mapped.itemId = ids.items.get(row.itemId);
      if (row.legacyDayId) mapped.legacyDayId = ids.days.get(row.legacyDayId);
      if (row.legs) mapped.legs = row.legs.map(leg => ({ ...leg, id: newId() }));
      if (store === 'files' || store === 'covers') blobs.set(mapped.id, sourceBlobs.get(row.id));
      return mapped;
    });
  }
  validateGraph(records);
  return { records, blobs };
}
