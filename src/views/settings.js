import { getPreference, setPreference, version, defaultCurrency, backupReminder, lastBackup } from '../preferences.js';
import { categorySuggestions } from '../projections.js';
import { currencies, commonCurrencies } from '../money.js';
import { clean, requireValue } from '../model.js';
import { download, assertStorage, shareableFile } from '../files.js';
import { today } from '../dates.js';
import { tripPath } from '../router.js';
import { el, action, nav, title, sectionTitle, muted, empty, input, select, field, submit, line, list, toolbar,
  humanSize, countLabel, when, form, confirmAction, dialog, join } from '../ui.js';

function installHelp(ctx) {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  return el('section', { class: 'panel section-panel' }, sectionTitle('Installazione'),
    installed ? muted('Stai usando Ithaca come app installata.') : [
      muted('Su iPhone, apri questa pagina in Safari, tocca Condividi e scegli “Aggiungi alla schermata Home”. Su desktop cerca l’opzione di installazione nel menu del browser.'),
      ctx.canInstall() && action('Installa Ithaca', () => ctx.install(), { class: 'secondary' })
    ]);
}

export function settings(ctx) {
  const codeLabels = new Intl.DisplayNames('it', { type: 'currency' });
  const choices = [...new Set([...commonCurrencies, ...currencies])].map(code => [code, codeLabels.of(code) + ' (' + code + ')']);
  const currency = select('currency', defaultCurrency(), choices, { onChange: event => ctx.run(async () => {
    setPreference('currency', event.target.value);
    ctx.toast('Valuta predefinita aggiornata.');
  }) });
  const storage = el('div', { class: 'stack small-gap', role: 'status' }, muted('Verifica dello spazio disponibile…'));
  async function populate() {
    const [persisted, estimate] = await Promise.allSettled([navigator.storage?.persisted?.(), navigator.storage?.estimate?.()]);
    if (!ctx.active()) return;
    const count = await ctx.repo.localAssetBytes();
    if (!ctx.active()) return;
    const stats = estimate.status === 'fulfilled' ? estimate.value : null;
    const persistence = persisted.status === 'fulfilled' ? persisted.value : undefined;
    storage.replaceChildren(...[muted('Documenti e copertine: ' + humanSize(count) + '.'),
      typeof stats?.quota === 'number' ? muted('Stima del browser: ' + humanSize(stats.usage ?? 0) + ' utilizzati su ' + humanSize(stats.quota) + ' per questa origine.') : null,
      muted(persistence === true ? 'Archiviazione persistente attiva.' : persistence === false ? 'Archiviazione persistente non concessa.' : 'Stato della persistenza non disponibile.')].filter(Boolean));
    if (persistence !== true && navigator.storage?.persist) {
      storage.append(toolbar(action('Richiedi archiviazione persistente', () => ctx.run(async () => {
        const allowed = await navigator.storage.persist();
        await populate();
        ctx.toast(allowed ? 'Archiviazione persistente attivata.' : 'Il browser non ha concesso la persistenza.');
      }))));
    }
  }
  populate().catch(error => { if (ctx.active()) storage.replaceChildren(muted(ctx.formError(error).message)); });
  return ['Impostazioni', el('div', { class: 'stack narrow' }, title('Impostazioni'),
    el('section', { class: 'panel section-panel' }, field('Valuta predefinita', currency, 'Usata per i nuovi costi.')),
    list([line('Suggerimenti per le categorie', 'Gestisci i nomi riutilizzabili', '/settings/categories', { icon: 'folder', color: 'lavanda' }),
      line('Backup e ripristino', backupReminder() ? 'È il momento di salvare una copia completa' : 'Esporta o importa i tuoi viaggi',
        '/settings/backup', { icon: 'download', color: 'terra' }),
      line('Google Drive e sincronizzazione', 'Collega l’archivio ai tuoi dispositivi', '/settings/drive', { icon: 'cloud', color: 'lavanda' })]),
    el('section', { class: 'panel section-panel' }, sectionTitle('Archiviazione'), storage,
      muted('I tuoi dati rimangono sul dispositivo. Un backup ti permette di recuperarli se il browser cancella l’archivio.')),
    installHelp(ctx), muted('ithaca. · Next ' + version))];
}

function renameSuggestion(ctx, row) {
  const box = dialog('Rinomina suggerimento', form(async data => {
    try {
      const name = clean(data.get('name'));
      requireValue(name, 'Inserisci un nome.');
      await ctx.repo.putSuggestion({ key: row.key, name, color: row.color, icon: row.icon, hidden: false });
      box.close(); await ctx.refresh(); ctx.redraw(); ctx.toast('Suggerimento aggiornato.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Nome', input('name', row.name, { required: true, maxlength: 120, autofocus: true })), submit('Salva nome')));
}

export function suggestions(ctx) {
  const rows = categorySuggestions(ctx.snapshot);
  return ['Suggerimenti per le categorie', el('div', { class: 'stack narrow' }, title('Suggerimenti per le categorie'),
    muted('I suggerimenti sono disponibili quando crei una categoria in un altro viaggio.'),
    rows.length ? list(rows.map(row => line(row.name, row.hidden ? 'Nascosto' : countLabel(row.count, 'informazione', 'informazioni'), null, {
      icon: row.icon, color: row.color, after: toolbar(
        row.hidden ? action('Ripristina', () => change(row, false), { class: 'plain' }) : action('Rinomina', () => renameSuggestion(ctx, row), { class: 'plain' }),
        !row.hidden && row.count === 0 && action('Rimuovi', () => change(row, true), { class: 'plain danger' }))
    }))) : empty('Nessun suggerimento', 'Le categorie dei tuoi viaggi saranno disponibili qui.'))];

  function change(row, hidden) {
    return ctx.run(async () => {
      await ctx.repo.putSuggestion({ key: row.key, name: row.name, color: row.color, icon: row.icon, hidden });
      await ctx.refresh(); ctx.redraw();
    });
  }
}

function reportText(report, data) {
  return ['Migrazione di Ithaca', 'Formato: ' + report.type + ' · versione ' + report.version,
    countLabel(data.trips.length, 'viaggio', 'viaggi') + ' · ' + countLabel(data.items.length, 'informazione', 'informazioni') + ' · ' +
      countLabel(data.files.length, 'documento', 'documenti'),
    countLabel(data.notes.length, 'appunto', 'appunti') + ' · ' + countLabel(data.days.length, 'giornata', 'giornate') + ' · ' +
      countLabel(data.covers.length, 'copertina', 'copertine'), '',
    report.type === 'Ithaca precedente' ? 'I dati storici aggiuntivi sono consultabili nei viaggi e nelle informazioni importate.' : '',
    ...(report.issues.length ? report.issues : ['Nessuna anomalia di conversione rilevata.'])].join('\n');
}

export function backups(ctx) {
  const chosen = ctx.route.query.get('trip') ?? '';
  const last = lastBackup();
  const lastStatus = el('p', { class: 'muted', role: 'status' }, !last ? 'Ultimo backup: non ancora effettuato.' :
    'Ultimo backup: ' + when(last.at) + (last.full ? ' · completo' : ' · singolo viaggio'));
  const progressBar = el('progress', { max: 1, value: 0, 'aria-label': 'Avanzamento del backup' });
  const progressLabel = el('p', { role: 'status' });
  const statePanel = el('div', { class: 'panel section-panel', hidden: true }, progressLabel, progressBar);
  const done = el('div', { class: 'stack small-gap', role: 'status' });
  const tripChoice = select('trip', ctx.snapshot.trips.some(row => row.id === chosen) ? chosen : '',
    [['', 'Scegli un viaggio'], ...ctx.snapshot.trips.map(row => [row.id, row.name])], { required: true });
  const importFile = input('backup', '', { type: 'file', accept: '.zip,.json,application/zip,application/json', required: true, multiple: true });
  const taskControls = [];
  let busy = false;
  function progress(label, value) { progressLabel.textContent = label; progressBar.value = value; }
  async function perform(fn, keepResult = false) {
    if (busy) return;
    busy = true;
    ctx.markDirty();
    statePanel.hidden = false;
    if (!keepResult) done.replaceChildren();
    taskControls.forEach(control => { control.inert = true; });
    progress('Preparazione…', 0);
    try { await fn(); }
    catch (error) { progressLabel.textContent = ctx.formError(error).message; throw ctx.formError(error); }
    finally {
      busy = false;
      ctx.clean();
      taskControls.forEach(control => { control.inert = false; });
    }
  }
  function recordExport(id) {
    const now = new Date();
    try {
      setPreference('lastBackup', { at: now.toISOString(), full: !id });
      if (!id) setPreference('lastFullBackup', now.toISOString());
    } catch { ctx.toast('Esportazione avviata. Il browser non ha memorizzato la data.'); }
    lastStatus.textContent = 'Ultimo backup: ' + when(now) + (id ? ' · singolo viaggio' : ' · completo');
  }
  function archiveActions(zip, name, onSaved, downloadLabel = 'Scarica ZIP') {
    const shareData = shareableFile(zip, name);
    return toolbar(action(downloadLabel, () => ctx.run(() => {
      download(zip, name);
      onSaved();
    }), { class: 'primary', icon: 'download' }),
    shareData && action('Condividi', async () => {
      try {
        await navigator.share(shareData);
        onSaved();
      } catch (error) {
        if (error.name !== 'AbortError') ctx.toast('Condivisione non riuscita. Puoi scaricare lo ZIP.');
      }
    }, { icon: 'share' }));
  }
  function showParts(split, id, name) {
    const sent = new Set();
    const part = input('part', '1', { type: 'number', min: 1, max: split.count, required: true });
    const ready = el('div', { class: 'stack small-gap' });
    const count = el('p', { class: 'muted', role: 'status' });
    const updateCount = () => { count.textContent = sent.size + ' di ' + split.count + ' parti inviate a download o condivisione.'; };
    updateCount();
    const formPart = form(data => perform(async () => {
      ready.replaceChildren();
      const number = Number(data.get('part'));
      try {
        const zip = await split.write(number, (label, value) => progress(label + ' · parte ' + number + ' di ' + split.count, value));
        const suffix = '-' + split.setId.slice(0, 8) + '-parte-' + number + '-di-' + split.count + '.zip';
        ready.replaceChildren(muted('Parte ' + number + ' di ' + split.count + ' · ' + humanSize(zip.size)),
          archiveActions(zip, name + suffix, () => {
            sent.add(number);
            updateCount();
            if (sent.size === split.count) recordExport(id);
            else if (number < split.count) part.value = String(number + 1);
          }, 'Scarica parte ' + number));
      } catch (error) {
        progress('Preparazione della parte interrotta.', 0);
        throw ctx.formError(error);
      }
    }, true), field('Parte da preparare', part), toolbar(submit('Prepara parte')));
    done.replaceChildren(el('div', { class: 'panel section-panel' }, sectionTitle('Backup in più parti'),
      muted('Salva tutte le parti. Per ripristinarle, selezionale insieme nella schermata di importazione.'),
      count, formPart, ready));
    progress('Pronto per preparare le ' + split.count + ' parti.', 0);
  }
  async function saveZip(id, forceParts = false) {
    return perform(async () => {
      const { prepareBackup, writeSingleBackup, splitBackup } = await import('../backup.js');
      await ctx.sync.ensureBackup(id);
      const snapshot = await ctx.repo.snapshot(true);
      const backup = prepareBackup(snapshot, id);
      const d = new Date();
      const hm = [d.getHours(), d.getMinutes()].map(value => String(value).padStart(2, '0')).join('');
      const name = 'ithaca-backup-' + today(d) + '-' + hm;
      if (forceParts || !backup.single) { showParts(splitBackup(backup), id, name); return; }
      let zip;
      try {
        zip = await writeSingleBackup(backup, progress);
      } catch (error) {
        if (!(error instanceof RangeError) && error.name !== 'QuotaExceededError') throw error;
        showParts(splitBackup(backup), id, name);
        return;
      }
      done.replaceChildren(archiveActions(zip, name + '.zip', () => recordExport(id)));
      progress('Archivio pronto. Scaricalo o condividilo per conservarlo.', 1);
    });
  }
  const exportAll = action('Esporta tutti i viaggi', () => ctx.run(() => saveZip(null)), { class: 'primary', icon: 'download' });
  const allParts = action('Esporta backup completo in parti', () => ctx.run(() => saveZip(null, true)));
  const single = form(data => saveZip(data.get('trip')), field('Viaggio', tripChoice), toolbar(
    submit('Esporta viaggio', { disabled: !ctx.snapshot.trips.length }),
    action('Esporta viaggio in parti', () => {
      if (tripChoice.reportValidity()) ctx.run(() => saveZip(tripChoice.value, true));
    })));
  const restore = form(async () => {
    await perform(async () => {
      const files = [...importFile.files];
      requireValue(files.length && files.every(file => file.size > 0), 'Scegli un archivio da importare.');
      const header = new Uint8Array(await files[0].slice(0, 4).arrayBuffer());
      requireValue(files.length === 1 || header[0] === 80 && header[1] === 75, 'Seleziona un solo JSON o tutte le parti ZIP di un unico backup.');
      const parsed = header[0] === 80 && header[1] === 75
        ? await (await import('../backup.js')).readBackup(files, progress)
        : await (await import('../legacy.js')).readLegacy(files[0], progress);
      const { records, blobs, report } = parsed;
      const content = reportText(report, records);
      const details = el('div', { class: 'panel section-panel' }, sectionTitle('Report di importazione'),
        el('pre', { class: 'legacy-data' }, content),
        toolbar(action('Salva il report', () => download(new Blob([content], { type: 'text/plain;charset=utf-8' }), 'ithaca-rapporto-importazione.txt'), { icon: 'download' })));
      done.replaceChildren(details);
      if (!records.trips.length && !records.suggestions.length) { progress('Il backup non contiene viaggi da importare.', 1); return; }
      const message = 'Verranno aggiunti ' + countLabel(records.trips.length, 'viaggio', 'viaggi') + ', ' +
        countLabel(records.items.length, 'informazione', 'informazioni') + ' e ' + countLabel(records.files.length, 'documento', 'documenti') + '.';
      if (!await confirmAction('Importare il backup?', message, 'Importa i dati', false)) { progress('Importazione annullata.', 0); return; }
      progress('Salvataggio dei dati…', 0.9);
      await assertStorage([...blobs.values()].reduce((sum, blob) => sum + blob.size, 0));
      await ctx.repo.importRecords(records, blobs);
      progress('Importazione completata.', 1);
      await ctx.refresh();
      const options = [['', 'Scegli un viaggio'], ...ctx.snapshot.trips.map(row => [row.id, row.name])];
      tripChoice.replaceChildren(...options.map(([value, name]) => el('option', { value }, name)));
      const submitButton = single.querySelector('[type=submit]');
      submitButton.disabled = !ctx.snapshot.trips.length;
      done.append(toolbar(nav('Vai a I miei viaggi', '/', { class: 'button primary' })));
      if (ctx.sync.current.binding && records.trips.length) done.append(muted('I viaggi importati restano locali fino alla conferma nelle impostazioni di Google Drive.'));
      importFile.value = '';
      ctx.toast('Backup importato.');
    });
  }, field('File di backup', importFile, 'Seleziona uno ZIP, tutte le parti ZIP insieme o un JSON storico Ithaca (versioni 1, 3 e 4).'), submit('Verifica e importa'));
  taskControls.push(exportAll, allParts, single, restore);
  return ['Backup e ripristino', el('div', { class: 'stack narrow' }, title('Backup e ripristino'),
    lastStatus, el('section', { class: 'panel section-panel' }, sectionTitle('Backup completo'), toolbar(exportAll, allParts)),
    el('section', { class: 'panel section-panel' }, sectionTitle('Backup di un singolo viaggio'), single),
    el('section', { class: 'panel section-panel' }, sectionTitle('Importa backup'), restore), statePanel, done)];
}
