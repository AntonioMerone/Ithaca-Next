import { binaryMime, validMime, limits, requireValue } from './model.js';

export async function assertStorage(size) {
  let estimate;
  try { estimate = await globalThis.navigator?.storage?.estimate?.(); }
  catch { /* The actual write will still be subject to the browser’s quota. */ }
  if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage) && estimate.quota - estimate.usage < size) {
    throw new DOMException('Spazio insufficiente', 'QuotaExceededError');
  }
}

export async function prepareFiles(files, { hash = true } = {}) {
  await assertStorage(files.reduce((sum, file) => sum + file.size, 0));
  const prepared = [];
  for (const file of files) {
    const mime = validMime(file.type) ? file.type : binaryMime;
    const blob = file.slice(0, file.size, mime);
    prepared.push({ name: file.name, mime, blob, ...(hash && { sha256: await digestBlob(blob) }) });
  }
  return prepared;
}

export async function digestBlob(blob, signal) {
  const { fingerprint, fingerprintHex } = await import('./fingerprint.js');
  const hash = fingerprint();
  const block = 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += block) {
    signal?.throwIfAborted();
    const size = Math.min(block, blob.size - offset);
    const bytes = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
    requireValue(bytes.length === size, 'Lettura incompleta del file originale.');
    hash.update(bytes);
  }
  signal?.throwIfAborted();
  return fingerprintHex(hash);
}

export async function compressCover(file) {
  requireValue(file.type.startsWith('image/'), 'Scegli una foto supportata.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('Il browser non riesce a leggere questa foto.'); });
    const ratio = Math.min(1, 1500 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.83));
    requireValue(blob && blob.size <= limits.cover, 'La copertina supera il limite dopo la compressione.');
    await assertStorage(blob.size);
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

export function fileName(file) {
  return (file.originalName || file.name).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim() || 'documento';
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function shareableFile(blob, name) {
  if (!navigator.share || !navigator.canShare) return null;
  try {
    const data = { files: [new File([blob], name, { type: blob.type })] };
    return navigator.canShare(data) ? data : null;
  } catch {
    return null;
  }
}
