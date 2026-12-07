// Validate the classic ZIP structure before reading any entry. Stored payloads
// remain Blob slices; compressed imports have a separate expansion budget.
import { Inflate } from '../vendor/fflate-0.8.2.mjs';
import { limits, requireValue } from './model.js';
import { classicZipMax, manifestMax } from './zip-write.js';

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const read = async (archive, start, end) => new Uint8Array(await archive.slice(start, end).arrayBuffer());
const decoder = new TextDecoder('utf-8', { fatal: true });
const failed = 'Struttura ZIP non valida o non supportata.';
const allowed = /^(?:manifest\.json|data\.json|(?:(?:parts\/)?(?:files|covers)\/[a-zA-Z0-9_-]{1,120}\.(?:pdf|jpg|png|webp|heic|heif|bin))(?:\/[0-9]{1,16})?)$/;
const compressedBudget = 64 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
  return i >>> 0;
});

export async function inspectZip(archive) {
  requireValue(archive.size >= 22 && archive.size <= classicZipMax, 'Archivio vuoto o fuori dai limiti del formato ZIP classico.');
  const tailOffset = Math.max(0, archive.size - 65_557);
  const tail = view(await read(archive, tailOffset, archive.size));
  let end = tail.byteLength - 22;
  while (end >= 0 && (tail.getUint32(end, true) !== 0x06054b50 ||
    end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)) end--;
  requireValue(end >= 0 && tail.getUint32(end + 4, true) === 0, failed);
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const offset = tail.getUint32(end + 16, true);
  requireValue(count >= 1 && count <= limits.entries && tail.getUint16(end + 8, true) === count &&
    length <= 5_000_000 && offset + length === tailOffset + end, failed);
  const data = await read(archive, offset, offset + length);
  const headers = view(data);
  const entries = new Map();
  let index = 0;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    requireValue(index + 46 <= length && headers.getUint32(index, true) === 0x02014b50, failed);
    const flags = headers.getUint16(index + 8, true);
    const method = headers.getUint16(index + 10, true);
    const crc = headers.getUint32(index + 16, true);
    const packed = headers.getUint32(index + 20, true);
    const size = headers.getUint32(index + 24, true);
    const nameSize = headers.getUint16(index + 28, true);
    const extra = headers.getUint16(index + 30, true);
    const comment = headers.getUint16(index + 32, true);
    const local = headers.getUint32(index + 42, true);
    const headerEnd = index + 46 + nameSize + extra + comment;
    requireValue(headerEnd <= length && nameSize > 0 && nameSize < 180 && !(flags & ~(0x0800 | 0x000e)) &&
      [0, 8].includes(method) && headers.getUint16(index + 34, true) === 0 && local + 30 + packed <= offset &&
      (method !== 0 || packed === size), failed);
    const name = decoder.decode(data.subarray(index + 46, index + 46 + nameSize));
    requireValue(allowed.test(name) && (name.startsWith('parts/') ? name.split('/').length === 4 : name.split('/').length <= 2) &&
      !entries.has(name), 'Percorso duplicato o non consentito nel backup.');
    const max = name === 'manifest.json' ? manifestMax : name === 'data.json' ? limits.json : name.startsWith('covers/') ? limits.cover : classicZipMax;
    if (method === 8) expanded += size;
    requireValue((size > 0 || /^(?:parts\/)?files\//.test(name)) && size <= max && expanded <= compressedBudget,
      'Dimensioni dichiarate o decompressione ZIP oltre i limiti di sicurezza.');
    entries.set(name, { name, flags, method, crc, packed, size, local, offset });
    index = headerEnd;
  }
  requireValue(index === length && entries.has('manifest.json'), failed);
  const sorted = [...entries.values()].sort((a, b) => a.local - b.local);
  requireValue(sorted[0].local === 0, failed);
  for (const [i, entry] of sorted.entries()) {
    const local = view(await read(archive, entry.local, entry.local + 30));
    requireValue(local.getUint32(0, true) === 0x04034b50 && local.getUint16(6, true) === entry.flags &&
      local.getUint16(8, true) === entry.method, failed);
    const nameSize = local.getUint16(26, true);
    const start = entry.local + 30;
    requireValue(nameSize === entry.name.length && decoder.decode(await read(archive, start, start + nameSize)) === entry.name, failed);
    entry.start = start + nameSize + local.getUint16(28, true);
    const end = entry.start + entry.packed;
    const boundary = sorted[i + 1]?.local ?? offset;
    if (entry.flags & 8) {
      requireValue(end + 12 === boundary || end + 16 === boundary, failed);
      const descriptor = view(await read(archive, end, boundary));
      const shift = descriptor.byteLength === 16 ? 4 : 0;
      requireValue((!shift || descriptor.getUint32(0, true) === 0x08074b50) &&
        descriptor.getUint32(shift, true) === entry.crc && descriptor.getUint32(shift + 4, true) === entry.packed &&
        descriptor.getUint32(shift + 8, true) === entry.size, failed);
    } else {
      requireValue(end === boundary && local.getUint32(14, true) === entry.crc &&
        local.getUint32(18, true) === entry.packed && local.getUint32(22, true) === entry.size, failed);
    }
  }
  return entries;
}

export async function extractEntry(archive, entry, mime, onChunk = () => {}) {
  let checksum = -1;
  let size = 0;
  const parts = [];
  function collect(chunk) {
    size += chunk.length;
    requireValue(size <= entry.size, 'Dimensione interna del backup incoerente.');
    for (let i = 0; i < chunk.length; i++) checksum = crcTable[(checksum ^ chunk[i]) & 255] ^ (checksum >>> 8);
    onChunk(chunk);
    if (entry.method !== 0) parts.push(chunk);
  }
  const source = archive.slice(entry.start, entry.start + entry.packed, mime);
  const inflate = entry.method === 8 ? new Inflate(collect) : null;
  const step = inflate ? 16_384 : 262_144;
  for (let i = 0; i < source.size; i += step) {
    const chunk = await read(source, i, i + step);
    if (inflate) inflate.push(chunk, i + step >= source.size);
    else collect(chunk);
  }
  requireValue(size === entry.size && ((~checksum) >>> 0) === entry.crc, 'Controllo di integrità ZIP fallito per ' + entry.name + '.');
  return inflate ? new Blob(parts, { type: mime }) : source;
}
