import { inspectFile, allowedMimes, mimeForName, limits, requireValue } from './model.js';

export async function assertStorage(size) {
  let estimate;
  try { estimate = await globalThis.navigator?.storage?.estimate?.(); }
  catch { /* The actual write will still be subject to the browser’s quota. */ }
  if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage) && estimate.quota - estimate.usage < size) {
    throw new DOMException('Spazio insufficiente', 'QuotaExceededError');
  }
}

export async function prepareFiles(files) {
  const prepared = [];
  let bytes = 0;
  for (const file of files) {
    const mime = mimeForName(file.name) || (allowedMimes.includes(file.type) ? file.type : null);
    requireValue(!file.name.match(/\.(?:html?|svg|exe|msi|js|bat|cmd|mp4|mov|webm)$/i) && mime && await inspectFile(file, mime),
      file.name + ' non è un PDF o un’immagine supportata.');
    prepared.push({ name: file.name, mime, blob: file.slice(0, file.size, mime) });
    bytes += file.size;
  }
  await assertStorage(bytes);
  return prepared;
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
  const ext = (file.originalName ?? '').split('.').at(-1)?.toLowerCase();
  const defaultExt = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };
  const suffix = ext && mimeForName('file.' + ext) === file.mime ? ext : defaultExt[file.mime];
  const name = file.name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim() || 'documento';
  return mimeForName(name) === file.mime ? name : name + '.' + suffix;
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
