import { validDriveId } from '../sync/drive-client.js';
import { driveFolderURL } from '../sync/sharing.js';
import { el, icon, nav, title, sectionTitle, muted, action, toolbar, check, input, select, field, dialog, confirmAction, countLabel, humanSize } from '../ui.js';

const place = '/settings/drive';
const stores = { trips: 'Viaggio', categories: 'Categoria', items: 'Informazione', notes: 'Nota', days: 'Giornata', files: 'Documento', covers: 'Copertina' };
const fields = { name: 'nome', title: 'titolo', text: 'testo', notes: 'note', color: 'colore', place: 'luogo', cost: 'spesa', startDate: 'partenza', endDate: 'ritorno', '$asset': 'originale' };
const folderLink = (id, text, key) => el('a', { class: 'button secondary', href: driveFolderURL(id, key),
  target: '_blank', rel: 'noopener noreferrer' }, text);

function label(status, tripId) {
  const guest = status.guests.find(entry => entry.trip === tripId);
  if (guest) {
    if (guest.legacy) return 'Serve un nuovo invito Drive';
    if (!status.online) return 'Offline · modifiche salvate sul dispositivo';
    if (!status.authorized || status.selectedAccount?.id !== guest.accountId) return 'Ricollega Google Drive';
    if (status.guestErrors[tripId]) return 'Errore di sincronizzazione';
    if (status.conflicts.some(row => row.tripId === tripId)) return 'Modifiche da riconciliare';
    if (status.phase === 'sync' || status.queue.some(row => row.tripId === tripId)) return 'Salvataggio in corso';
    return 'Sincronizzato';
  }
  if (status.mode === 'local') return 'Solo memoria locale';
  if (tripId && status.assignments[tripId] && status.assignments[tripId] !== status.binding?.account.id) return 'Viaggio associato a un altro account Google';
  if (!status.online) return 'Offline · modifiche salvate sul dispositivo';
  if (!status.authorized) return 'Ricollega Google Drive';
  if (!status.binding?.enabled) return 'Verifica accesso a Google Drive';
  if (status.phase === 'sync') return 'Salvataggio in corso';
  if (status.error) return 'Errore di sincronizzazione';
  const inArchive = row => tripId ? row.tripId === tripId : status.assignments[row.tripId] === status.binding.account.id;
  if (status.conflicts.some(inArchive)) return 'Modifiche da riconciliare';
  if (status.queue.some(inArchive) || !status.binding.dataLast) return 'Salvataggio in corso';
  return 'Sincronizzato';
}

export function driveIndicator(ctx, tripId) {
  const link = nav(null, place, { class: 'button icon-button', icon: 'cloud' });
  ctx.cleanup(ctx.sync.subscribe(status => {
    const guest = status.guests.some(guest => guest.trip === tripId);
    link.hidden = status.reconnectRequired || (!guest && !(tripId ? status.assignments[tripId] : status.binding));
    const text = label(status, tripId);
    link.title = text;
    link.setAttribute('aria-label', text);
    const symbol = text === 'Sincronizzato' ? 'cloudCheck' : status.phase === 'sync' ? 'refresh'
      : status.error || text === 'Modifiche da riconciliare' ? 'warning' : !status.online || text === 'Salvataggio in corso' ? 'clock' : 'cloud';
    if (link.dataset.symbol !== symbol) { link.replaceChildren(icon(symbol, 19)); link.dataset.symbol = symbol; }
  }));
  return link;
}

export function driveReconnect(ctx) {
  const label = 'Ricollega Google Drive';
  let ready = false;
  let preparing;
  const button = action(el('span', { class: 'drive-reconnect-label' }, label), () => {
    if (ready && ctx.sync.current.online) ctx.run(() => ctx.sync.connect());
    else ctx.go(place);
  }, { class: 'primary drive-reconnect', icon: 'warning', ariaLabel: label, attrs: { title: label, hidden: true } });
  ctx.cleanup(ctx.sync.subscribe(status => {
    button.hidden = !status.reconnectRequired;
    if (!button.hidden && status.online) preparing ??= ctx.sync.prepare().then(() => { ready = true; }, () => {});
  }));
  return button;
}

function valueText(value) {
  if (value === null) return 'Eliminazione';
  if (value === undefined || value === '') return 'Vuoto';
  if (typeof value !== 'object') return String(value);
  if (value.sha && value.size) return humanSize(value.size) + ' · SHA-256 ' + value.sha;
  return value.name || value.title || value.text || value.date || JSON.stringify(value, null, 2);
}

function resolve(ctx, conflict) {
  const [store] = conflict.key.split('/');
  const heading = stores[store] + (fields[conflict.field] ? ' · ' + fields[conflict.field] : '');
  const box = dialog('Scegli una versione', el('div', { class: 'stack' }, muted(heading),
    conflict.variants.map(({ value }, index) => el('div', { class: 'panel section-panel' },
      el('pre', { class: 'legacy-data' }, valueText(value)),
      action(value === null ? 'Conferma eliminazione' : 'Usa questa versione', () => ctx.run(async () => {
        await ctx.sync.resolve(conflict, index);
        box.close();
        ctx.toast('Scelta salvata.');
      }))))));
}

export function driveSettings(ctx) {
  const sync = ctx.sync;
  const connection = el('div', { class: 'stack small-gap' });
  const controls = el('div', { class: 'stack small-gap' });
  const tripFolders = el('div', { class: 'stack small-gap' });
  const chooser = el('div', { class: 'stack small-gap' });
  const reconciliation = el('div', { class: 'stack small-gap' });
  const probeDetails = el('details', { class: 'panel section-panel' }, el('summary', {}, 'Collaudo Drive con dati sintetici'));
  const probeId = input('probe-id', '', { maxlength: 160, autocomplete: 'off' });
  const probeResult = el('p', { class: 'muted', role: 'status' });
  const probeEvidence = el('pre', { class: 'legacy-data', hidden: true });
  const specifiedId = input('archive-id', '', { maxlength: 160, autocomplete: 'off' });
  const chooserMode = select('drive-mode', sync.current.mode, [
    ['personal', 'Google Drive personale'], ['local', 'Solo memoria locale']
  ]);
  const advancedControls = el('div', { class: 'stack small-gap' });
  const personalControls = el('div', { class: 'stack small-gap' });
  const personalTrips = el('div', { class: 'stack small-gap' });
  const advanced = el('details', { class: 'panel section-panel' }, el('summary', {}, 'Impostazioni avanzate'),
    field('Archivio', chooserMode, 'Un archivio locale già associato rimane legato allo stesso account e alla stessa cartella.'), advancedControls, tripFolders);
  let identityReady = false;
  let preparing = false;
  let working = false;
  let readyError = '';
  const run = async task => {
    if (working) return;
    working = true;
    draw();
    try { await task(); }
    catch (error) { sync.report(error); }
    finally { working = false; if (ctx.active()) draw(); }
  };
  function prepare() {
    if (preparing) return;
    preparing = true;
    sync.prepare().then(() => { identityReady = true; readyError = ''; }).catch(error => { readyError = error.message; })
      .finally(() => { preparing = false; if (ctx.active()) draw(); });
  }
  function authenticate(switchAccount = false) {
    if (identityReady || (!switchAccount && sync.current.authorized)) return run(async () => {
      if (await sync.connect({ switchAccount }) && !sync.current.binding && sync.current.roots?.length === 1) {
        const [root] = sync.current.roots;
        await sync.preview(root.id, root.resourceKey);
      }
    });
    prepare();
  }
  const probe = (readOnly = false) => run(async () => {
    const id = probeId.value.trim();
    if (readOnly && !validDriveId(id)) throw new Error('Inserisci l’identificativo della cartella di collaudo.');
    const result = await sync.probe(readOnly ? id : undefined);
    probeId.value = result.root;
    probeResult.textContent = 'File sintetici verificati su Drive. Identificativo della cartella: ' + probeId.value;
    probeEvidence.textContent = ['Viaggio · ' + result.trip, 'Documenti · ' + result.documents, '_sync · ' + result.operations,
      ...result.files.map(file => file.name + ' · ' + file.id + '\nSHA-256 · ' + file.sha)].join('\n');
    probeEvidence.hidden = false;
  });
  probeDetails.append(muted('La prova usa una cartella separata dai tuoi viaggi. Per la seconda sessione, copia l’identificativo qui sotto.'),
    field('Identificativo cartella di collaudo', probeId), toolbar(action('Crea e verifica la prova', () => probe()),
      action('Verifica la prova esistente', () => probe(true))), probeResult, probeEvidence);
  chooserMode.addEventListener('change', () => {
    const mode = chooserMode.value;
    readyError = '';
    run(() => sync.setMode(mode));
  });

  function draw(status = sync.current) {
    const { binding, authorized, roots, preview, error, online, phase, queue, storageQuota, conflicts, imports, mode } = status;
    const remote = mode !== 'local';
    const shownError = error || readyError;
    const pendingHere = binding ? queue.filter(row => status.assignments[row.tripId] === binding.account.id).length : 0;
    const missingHere = binding ? status.documents.filter(doc => status.assignments[doc.trip.id] === binding.account.id)
      .reduce((sum, doc) => sum + (doc.missing ?? 0), 0) : 0;
    connection.replaceChildren(
      el('p', { role: 'status' }, remote && !binding && !status.reconnectRequired ?
        (authorized ? 'Account autorizzato · archivio non ancora associato' : 'Google Drive scollegato') : label(status)),
      (binding?.account || status.selectedAccount) ? muted((binding?.account ?? status.selectedAccount).email) : '',
      remote && binding?.last ? muted('Ultima sincronizzazione riuscita · ' + new Date(binding.last).toLocaleString('it-IT')) : '',
      status.downloading ? muted('Download di un allegato in corso…') : '',
      shownError ? el('p', { role: 'alert', class: 'file-warning' }, shownError) : '');
    const disabled = working || Boolean(phase);
    chooserMode.value = mode;
    chooserMode.disabled = disabled;
    controls.replaceChildren(toolbar(
      (!authorized || binding && !binding.enabled) && action(authorized ? 'Verifica accesso a Google Drive' :
        status.reconnectRequired ? 'Ricollega Google Drive' : 'Collega Google Drive', () => authenticate(),
        { class: 'primary', disabled: disabled || !online || (!authorized && preparing), icon: 'cloud' }),
      (binding || status.selectedAccount) && action('Cambia account', () => authenticate(true), { disabled: disabled || !online || preparing }),
      remote && binding?.enabled && authorized && action(shownError ? 'Riprova' : 'Sincronizza adesso', () => run(() => sync.sync()), { class: 'primary', disabled: disabled || !online }),
      remote && !authorized && action('Continua in locale', () => run(async () => {
        await sync.setMode('local');
        ctx.go('/', { replace: true, reset: true });
      })),
      binding && folderLink(binding.root, 'Apri archivio su Google Drive', binding.resourceKey)));
    if (status.guests.length) controls.append(sectionTitle('Viaggi ricevuti tramite invito'),
      ...status.guests.map(guest => {
        const trip = status.trips.find(row => row.id === guest.trip);
        return el('div', { class: 'stack small-gap' },
          muted((trip?.name ? trip.name + ' · ' : '') + (status.guestErrors[guest.trip] || label(status, guest.trip))),
          status.pickerConfigured && authorized && !guest.legacy && guest.accountId === status.selectedAccount?.id && status.guestErrors[guest.trip] &&
          action('Autorizza contenuti in Picker', () => run(async () => {
            if (await sync.authorizeContents(guest.folder)) await sync.sync();
          })));
      }), authorized && status.guests.some(guest => !guest.legacy && guest.accountId === status.selectedAccount?.id) &&
        toolbar(action('Sincronizza viaggi condivisi', () => run(() => sync.sync()), { disabled: disabled || !online })));
    const options = [
      remote && binding && check('Sincronizzazione automatica', 'sync-auto', binding.automatic, event => run(() => sync.settings({ automatic: event.target.checked }))),
      remote && binding && check('Download automatico dei documenti', 'sync-download', binding.downloads, event => run(() => sync.settings({ downloads: event.target.checked }))),
      remote && authorized && action('Scollega Google Drive', () => run(() => sync.disconnect()), { disabled })
    ].filter(Boolean);
    advancedControls.replaceChildren(...[
      binding && muted(countLabel(pendingHere, 'modifica in attesa', 'modifiche in attesa') + ' · ' + countLabel(missingHere, 'allegato da scaricare', 'allegati da scaricare')),
      status.uploading ? muted('Upload in corso · ' + status.uploading.name + ' · ' + status.uploading.percent + ' %') : status.step && muted(status.step),
      storageQuota?.limit && muted('Spazio Drive disponibile · ' + humanSize(Math.max(0, Number(storageQuota.limit) - Number(storageQuota.usage || 0)))),
      (status.diagnostic || status.lastUploadFailure) && muted(status.diagnostic || status.lastUploadFailure)
    ].filter(Boolean));
    personalControls.replaceChildren(...options);
    if (tripFolders.parentNode !== personalTrips) personalTrips.append(tripFolders);
    tripFolders.replaceChildren();
    const accountDocuments = binding ? status.documents.filter(doc => status.assignments[doc.trip.id] === binding.account.id) : [];
    if (remote && accountDocuments.length) tripFolders.append(sectionTitle('Cartelle dei viaggi su Drive'), ...accountDocuments.map(doc =>
      el('section', { class: 'panel section-panel' }, el('h3', {}, doc.trip.name),
        muted(countLabel(doc.local, 'documento locale', 'documenti locali') + ' · ' +
          countLabel(doc.confirmed, 'documento confermato su Drive', 'documenti confermati su Drive') + ' · ' +
          countLabel(doc.pending, 'documento in attesa di caricamento', 'documenti in attesa di caricamento')),
        doc.folder ? toolbar(folderLink(doc.folder, 'Apri cartella del viaggio')) :
          muted(imports.includes(doc.trip.id) ? 'Viaggio importato · in attesa di conferma' : 'Cartella Drive non ancora confermata'))));
    chooser.replaceChildren();
    if (authorized && status.pickerConfigured && (!binding || !binding.enabled)) {
      chooser.append(toolbar(action('Seleziona in Google Picker', () => run(() => sync.pickArchive()), { disabled })));
    }
    if (authorized && !binding && roots) {
      if (roots.length > 1) chooser.append(muted('Google Drive contiene più archivi ITHACA. Scegli quale collegare.'));
      for (const root of roots) chooser.append(toolbar(action('Verifica ' + root.name + ' (' + root.id + ')', () => run(() => sync.preview(root.id, root.resourceKey)), { disabled })));
      if (!roots.length) chooser.append(muted('Nessun archivio ITHACA visibile con questa autorizzazione. Se ne hai già uno, prova a indicarlo prima di crearne un altro.'),
        toolbar(action('Prepara nuovo archivio ITHACA', () => run(() => sync.preview(null)), { disabled })));
      chooser.append(field('Identificativo archivio ITHACA esistente', specifiedId), toolbar(action('Verifica cartella', () => run(async () => {
        const id = specifiedId.value.trim();
        if (!validDriveId(id)) throw new Error('Inserisci l’identificativo della cartella ITHACA.');
        await sync.preview(id);
      }), { disabled })));
      if (preview) chooser.append(el('div', { class: 'panel section-panel' }, sectionTitle('Prima sincronizzazione'),
        muted(countLabel(preview.local, 'viaggio locale', 'viaggi locali') + ' · ' + countLabel(preview.remote, 'viaggio su Drive', 'viaggi su Drive')),
        muted('Il primo archivio può includere i viaggi locali. Gli archivi degli altri account rimangono separati.'),
        toolbar(nav('Backup e ripristino', '/settings/backup'), action(preview.root ? 'Collega archivio' : 'Crea e collega archivio',
          () => run(() => sync.bind()), { class: 'primary', disabled }))));
    }
    reconciliation.replaceChildren();
    if (remote && imports.length) reconciliation.append(muted(countLabel(imports.length, 'viaggio importato', 'viaggi importati') + ' in attesa di conferma.'),
      toolbar(action('Includi i viaggi importati', () => run(async () => {
        if (await confirmAction('Condividere i viaggi importati?', 'I viaggi importati verranno aggiunti all’archivio ITHACA collegato.', 'Includi viaggi', false)) await sync.acceptImports();
      }))));
    if (conflicts.length) reconciliation.append(sectionTitle('Modifiche da riconciliare'), ...conflicts.map(conflict => {
      const trip = status.trips?.find(row => row.id === conflict.tripId);
      const kind = stores[conflict.key.split('/')[0]];
      return toolbar(action('Confronta ' + kind.toLowerCase() + (trip ? ' · ' + trip.name : ''), () => resolve(ctx, conflict)));
    }));
    probeDetails.hidden = !remote || !authorized;
    if (online && !identityReady && !preparing && !readyError) prepare();
  }
  ctx.cleanup(sync.subscribe(draw));
  sync.refresh().catch(sync.report);
  return ['Google Drive e sincronizzazione', el('div', { class: 'stack narrow' }, title('Google Drive e sincronizzazione'),
    el('section', { class: 'panel section-panel' }, connection, controls, personalControls, chooser), personalTrips, advanced, reconciliation, probeDetails)];
}
