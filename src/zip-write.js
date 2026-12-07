import { Zip, ZipPassThrough } from '../vendor/fflate-0.8.2.mjs';
import { fingerprint, fingerprintHex } from './fingerprint.js';
import { limits, requireValue } from './model.js';

export const classicZipMax = 0xffff_fffe;
export const manifestMax = 3_000_000;
const block = 262_144;
const entryBytes = (name, size) => 92 + 2 * name.length + size;

export function fitsSingleZip(data, assets) {
  const capacity = assets.reduce((total, asset) => total + entryBytes(asset.path, asset.size),
    22 + entryBytes('data.json', data.size) + entryBytes('manifest.json', manifestMax));
  return assets.length + 2 <= limits.entries && capacity <= classicZipMax;
}

export { fingerprint, fingerprintHex };

export function zipWriter() {
  const parts = [];
  let chunkInFlight;
  let payload;
  let forwarded = false;
  let failure;
  let finished = false;
  let size = 22;
  let entries = 0;
  const zip = new Zip((error, chunk, final) => {
    if (error) failure = error;
    else if (chunk === chunkInFlight) {
      // ZipPassThrough forwards the exact input chunk synchronously. Carry the
      // original Blob instead of retaining the byte arrays emitted by fflate.
      forwarded = true;
      if (payload) parts.push(payload);
      payload = null;
    } else {
      parts.push(chunk);
      finished = final;
    }
  });
  return {
    async add(name, blob, progress = () => {}) {
      size += entryBytes(name, blob.size);
      requireValue(size <= classicZipMax && ++entries <= limits.entries, 'L’archivio richiede l’esportazione in più parti.');
      const file = new ZipPassThrough(name);
      const hash = fingerprint();
      zip.add(file);
      payload = blob;
      for (let start = 0; start === 0 || start < blob.size; start += block) {
        const end = Math.min(start + block, blob.size);
        const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
        requireValue(bytes.length === end - start, 'Lettura incompleta di ' + name + '.');
        hash.update(bytes);
        forwarded = false;
        chunkInFlight = bytes;
        file.push(bytes, end === blob.size);
        chunkInFlight = null;
        if (failure) throw failure;
        requireValue(forwarded, 'Errore nella scrittura incrementale del backup.');
        progress(bytes.length);
      }
      return fingerprintHex(hash);
    },
    finish() {
      zip.end();
      if (failure) throw failure;
      requireValue(finished, 'L’archivio ZIP è incompleto.');
      const blob = new Blob(parts, { type: 'application/zip' });
      requireValue(blob.size === size, 'Dimensione ZIP generata incoerente.');
      return blob;
    }
  };
}
