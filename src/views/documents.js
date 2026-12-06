import { tripPath } from '../router.js';
import { clean, optional, fileAccept, limits, requireValue } from '../model.js';
import { matches } from '../projections.js';
import { prepareFiles, download, fileName, shareableFile } from '../files.js';
import { infoUrl } from './trips.js';
import { el, icon, action, nav, title, sectionTitle, muted, empty, input, select, field, submit, line, list,
  toolbar, humanSize, countLabel, join, menu, menuButton, form, confirmAction, dialog, chips } from '../ui.js';

const pdf = item => item.mime === 'application/pdf';
export const documentType = file => pdf(file) ? 'PDF' : file.mime.split('/')[1].toUpperCase();
const fileInfo = file => join(documentType(file), humanSize(file.size));
const fileUrl = file => tripPath(file.tripId, 'documents/' + file.id);

async function exportFile(ctx, file) {
  await ctx.run(async () => {
    const blob = await ctx.repo.getBlob(file.id) ?? (ctx.sync.shared(file.tripId) ? await ctx.sync.download(file.id) : null);
    requireValue(blob, 'Il file originale non è disponibile.');
    download(blob, fileName(file));
  });
}

function editFile(ctx, file) {
  const box = dialog('Modifica documento', form(async data => {
    try {
      await ctx.repo.updateFile({ ...file, name: clean(data.get('name')), itemId: optional(data.get('item')), label: optional(data.get('label')) }, file);
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Documento aggiornato.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Nome visualizzato', input('name', file.name, { required: true, maxlength: 300, autofocus: true })),
  field('Informazione collegata', select('item', file.itemId ?? '', [['', 'Documento del viaggio'], ...ctx.data.items.map(row => [row.id, row.title])])),
  field('Etichetta', input('label', file.label, { placeholder: 'Generale' }), 'Usata per i documenti del viaggio.'),
  submit('Salva documento')));
}

async function removeFile(ctx, file, onDelete) {
  if (!await confirmAction('Eliminare il documento?', '“' + file.name + '” verrà rimosso dal viaggio e dalle informazioni collegate.' + ctx.sharedDeletion(file.tripId), 'Elimina documento')) return;
  await ctx.run(async () => {
    await ctx.repo.deleteFile(ctx.trip.id, file.id);
    await ctx.refresh();
    if (onDelete) onDelete();
    else ctx.redraw();
    ctx.toast('Documento eliminato.');
  });
}

export function uploadDialog(ctx, itemId = '') {
  const picking = input('files', '', { type: 'file', multiple: true, accept: fileAccept, required: true, autofocus: true });
  const picked = el('div', { class: 'stack small-gap', role: 'status' });
  picking.addEventListener('change', () => picked.replaceChildren(...[...picking.files].map(file =>
    el('p', { class: file.size > limits.warning ? 'file-warning' : 'muted' }, join(file.name, humanSize(file.size),
      file.size > limits.warning ? 'file grande' : '')))));
  const target = select('item', itemId, [['', 'Documento del viaggio'], ...ctx.data.items.map(row => [row.id, row.title])]);
  const label = field('Etichetta', input('label', '', { placeholder: 'Generale' }));
  label.hidden = Boolean(itemId);
  target.addEventListener('change', () => { label.hidden = Boolean(target.value); });
  const box = dialog(itemId ? 'Aggiungi allegati' : 'Aggiungi documenti', form(async data => {
    try {
      const prepared = await prepareFiles([...picking.files]);
      requireValue(prepared.length, 'Seleziona almeno un file.');
      await ctx.repo.addFiles(ctx.trip.id, optional(data.get('item')), prepared, optional(data.get('label')));
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast(countLabel(prepared.length, 'file salvato', 'file salvati') + '.');
    } catch (error) { throw ctx.formError(error); }
  }, field('File', picking, 'PDF, JPEG, PNG, WebP e HEIC/HEIF. Lo spazio disponibile dipende dal dispositivo.'), picked,
  field('Informazione collegata', target), label, submit('Salva file')));
}

export function fileRow(ctx, file, { controls = false } = {}) {
  const item = ctx.data.item(file.itemId);
  const row = line(file.name, join(item?.title, fileInfo(file)), fileUrl(file), {
    icon: pdf(file) ? 'file' : 'image', color: pdf(file) ? 'terra' : 'lavanda',
    after: controls ? menu('Menu documento ' + file.name, [
      menuButton('Rinomina o collega', () => editFile(ctx, file)),
      menuButton('Esporta', () => exportFile(ctx, file)),
      menuButton('Elimina', () => removeFile(ctx, file), true)
    ]) : null
  });
  if (ctx.sync.shared(file.tripId)) {
    const status = el('small', { class: 'muted' });
    row.querySelector('.row-copy')?.append(status);
    ctx.repo.getBlob(file.id).then(blob => {
      if (!ctx.active()) return;
      status.textContent = blob ? 'Disponibile offline' : 'Da scaricare';
    }).catch(() => { status.textContent = 'Stato documento non disponibile'; });
  }
  return row;
}

export function documents(ctx, item = null) {
  const docs = item ? ctx.data.attachments(item.id) : ctx.data.files;
  const heading = item ? 'Allegati' : 'Documenti';
  const filter = ctx.route.query.get('filter') ?? 'all';
  const search = input('file-search', ctx.route.query.get('q') ?? '', { type: 'search', placeholder: 'Cerca un documento',
    'aria-label': 'Cerca un documento', class: 'search-input', 'data-focus': 'file-search' });
  const rows = el('div', { class: 'stack' });
  function populate() {
    const groups = new Map();
    const visible = docs.filter(file => matches(search.value, file.name) &&
      (filter === 'all' || filter === 'pdf' && pdf(file) || filter === 'images' && !pdf(file)));
    for (const file of visible) {
      const linked = ctx.data.item(file.itemId);
      const key = linked ? ctx.data.category(linked.categoryId)?.name ?? 'Generale' : file.label || 'Generale';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(file);
    }
    rows.replaceChildren(...(groups.size ? [...groups].sort(([a], [b]) => a.localeCompare(b, 'it')).map(([name, files]) => el('section', { class: 'stack small-gap' },
      sectionTitle(join(name, countLabel(files.length, 'file', 'file'))), list(files.map(file => fileRow(ctx, file, { controls: true }))))
    ) : [empty(docs.length ? 'Nessun documento corrispondente' : 'Nessun documento', docs.length ? 'Modifica i filtri o la ricerca.' : 'Aggiungi biglietti, prenotazioni o altre immagini.', null, 'folder')]));
  }
  search.addEventListener('input', () => { ctx.query({ q: search.value }); populate(); });
  populate();
  return [heading, el('div', { class: 'stack' }, title(heading, join(item?.title ?? ctx.trip.name, countLabel(docs.length, 'documento', 'documenti'))),
    search, chips('Tipo di documento', [['all', 'Tutti'], ['pdf', 'PDF'], ['images', 'Immagini']], filter, value => { ctx.query({ filter: value }); ctx.redraw(); }),
    rows, toolbar(action(item ? 'Aggiungi allegati' : 'Aggiungi documenti', () => uploadDialog(ctx, item?.id), { class: 'primary', icon: 'plus' })))];
}

async function renderPdf(ctx, blob, target) {
  const lib = await import('../../vendor/pdfjs-5.4.624/pdf.min.mjs');
  if (!ctx.active()) return;
  const dir = new URL('../../vendor/pdfjs-5.4.624/', import.meta.url);
  lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', dir).href;
  let cancelled = false;
  let readError;
  const range = new lib.PDFDataRangeTransport(blob.size, null);
  range.abort = () => { cancelled = true; };
  range.requestDataRange = (begin, end) => {
    blob.slice(begin, end).arrayBuffer().then(buffer => {
      if (!cancelled) range.onDataRange(begin, new Uint8Array(buffer));
    }).catch(error => {
      readError = error;
      if (!cancelled && ctx.active()) target.replaceChildren(muted('Memoria o lettura del PDF non disponibile. Puoi esportare il file originale.'));
      job.destroy().catch(() => {});
    });
  };
  const job = lib.getDocument({
    range, rangeChunkSize: 262_144, disableAutoFetch: true, disableStream: true,
    isEvalSupported: false, stopAtErrors: true,
    standardFontDataUrl: new URL('standard_fonts/', dir).href, cMapUrl: new URL('cmaps/', dir).href,
    cMapPacked: true, wasmUrl: new URL('wasm/', dir).href, iccUrl: new URL('iccs/', dir).href
  });
  ctx.cleanup(() => { job.destroy().catch(() => {}); });
  const doc = await job.promise.catch(error => {
    if (!readError) throw error;
    return null;
  });
  if (!doc) return;
  if (!ctx.active()) return;
  const canvas = el('canvas', { class: 'pdf-canvas', role: 'img', 'aria-label': 'Anteprima della pagina PDF' });
  const status = el('p', { class: 'muted pdf-status', role: 'status' });
  const pageNumber = input('page', '1', { type: 'number', min: 1, max: doc.numPages, 'aria-label': 'Numero pagina PDF' });
  const previous = action(null, () => draw(page - 1), { class: 'icon-button', icon: 'arrow', ariaLabel: 'Pagina precedente' });
  const next = action(null, () => draw(page + 1), { class: 'icon-button', icon: 'right', ariaLabel: 'Pagina successiva' });
  const controls = doc.numPages > 1 ? form(async values => draw(Number(values.get('page'))),
    toolbar(previous, pageNumber, el('span', {}, '/ ' + doc.numPages), submit('Vai'), next)) : null;
  const pageView = el('div', { class: 'pdf-sheet' }, canvas);
  let page = 1;
  let renderTask;
  let drawId = 0;
  async function draw(requested) {
    if (!Number.isInteger(requested) || requested < 1 || requested > doc.numPages) return;
    const id = ++drawId;
    page = requested;
    pageNumber.value = String(page);
    previous.disabled = page === 1;
    next.disabled = page === doc.numPages;
    renderTask?.cancel();
    try {
      status.textContent = 'Apertura pagina ' + page + '…';
      const sheet = await doc.getPage(page);
      if (id !== drawId || !ctx.active()) return;
      const natural = sheet.getViewport({ scale: 1 });
      const scale = Math.min(2.6, 1800 / natural.width, 2200 / natural.height, Math.max(640, pageView.clientWidth * devicePixelRatio) / natural.width);
      const viewport = sheet.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      renderTask = sheet.render({ canvas, viewport });
      await renderTask.promise;
      if (id === drawId) status.textContent = 'Pagina ' + page + ' di ' + doc.numPages;
    } catch (error) {
      if (error.name === 'RenderingCancelledException' || !ctx.active()) return;
      status.textContent = 'Anteprima non disponibile per questa pagina. Puoi esportare il file originale.';
    }
  }
  target.replaceChildren(...[controls, status, pageView].filter(Boolean));
  await draw(1);
}

export function viewer(ctx, file) {
  const preview = el('div', { class: 'panel preview', 'aria-label': 'Anteprima documento' }, muted('Apertura del file…'));
  const buttons = toolbar();
  const item = ctx.data.item(file.itemId);
  const removeLocal = menuButton('Rimuovi solo la copia locale', () => ctx.run(async () => {
    if (await confirmAction('Rimuovere la copia locale?', 'Potrai scaricare nuovamente il documento da Drive.', 'Rimuovi copia locale')) await ctx.sync.evict(file.id);
  }));
  removeLocal.hidden = true;
  ctx.repo.getBlob(file.id).then(async blob => {
    if (!ctx.active()) return;
    if (!blob) {
      const shared = ctx.sync.shared(file.tripId);
      preview.replaceChildren(...[muted(shared ? navigator.onLine ? 'Il documento deve essere scaricato da Google Drive.' : 'Il documento deve essere scaricato. Torna online per aprirlo.' : 'Il file originale non è disponibile.'),
        shared && navigator.onLine && action('Scarica documento', () => ctx.run(async () => {
          preview.replaceChildren(muted('Download in corso…'));
          try { await ctx.sync.download(file.id); if (ctx.active()) ctx.redraw(); }
          catch (error) { if (ctx.active()) { ctx.redraw(); ctx.toast(ctx.formError(error).message); } }
        }), { class: 'primary', icon: 'download' })].filter(Boolean));
      return;
    }
    if (ctx.sync.shared(file.tripId) && await ctx.repo.sync.asset(file.id)) removeLocal.hidden = false;
    if (!ctx.active()) return;
    const name = fileName(file);
    buttons.prepend(action('Esporta file', () => ctx.run(() => download(blob, name)), { class: 'primary', icon: 'download' }));
    const shareData = shareableFile(blob, name);
    if (shareData) {
      buttons.append(action('Condividi', async () => {
        try { await navigator.share(shareData); }
        catch (error) { if (error.name !== 'AbortError') ctx.toast('Condivisione non riuscita. Puoi esportare il file.'); }
      }, { class: 'secondary', icon: 'share' }));
    }
    if (pdf(file)) { await renderPdf(ctx, blob, preview); return; }
    const img = el('img', { alt: file.name, src: ctx.objectURL(blob), class: 'document-image' });
    img.addEventListener('error', () => preview.replaceChildren(muted('Questo browser non può mostrare l’anteprima. Esporta il file per aprirlo con un’app del dispositivo.')), { once: true });
    preview.replaceChildren(img);
  }).catch(() => { if (ctx.active()) preview.replaceChildren(muted('Anteprima non disponibile. Esporta il file originale per aprirlo sul dispositivo.')); });
  return [file.name, el('div', { class: 'stack' }, title(file.name, join(ctx.trip.name, fileInfo(file)),
    menu('Menu documento', [menuButton('Rinomina o collega', () => editFile(ctx, file)),
      removeLocal,
      menuButton('Elimina documento', () => removeFile(ctx, file, () => ctx.back(tripPath(ctx.trip.id, 'documents'))), true)])),
  buttons, item && nav('Apri informazione: ' + item.title, infoUrl(item.tripId, item.id), { class: 'text-link' }), preview)];
}
