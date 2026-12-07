import { newId, requireValue } from '../model.js';
import { config } from './config.js';
import { createDriveClient, isRetryableDriveError } from './drive-client.js';
import { loadIdentity, requestDriveToken } from './google-auth.js';
import { createArchive, discover, runProbe, tags, verifyRoot, verifySharedFolder } from './archive.js';
import { projectTrip } from './operations.js';
import { chooseDriveFolder, pickerConfigured } from './google-picker.js';
import { directAnyonePermission, manageTripLink } from './sharing.js';

const online = () => navigator.onLine !== false;
const stopped = () => new DOMException('Sincronizzazione interrotta.', 'AbortError');

export function createSyncEngine(repo, { authorize = requestDriveToken, prepare = loadIdentity, client = createDriveClient } = {}) {
  const store = repo.sync;
  const listeners = new Set();
  const transfers = new Map();
  const owner = newId();
  let credential;
  let access = { mode: 'personal' };
  let controller;
  let working;
  let timer;
  let expiry;
  let retryAfter = 0;
  let consecutiveErrors = 0;
  let wakePending = false;
  let waking;
  let layoutKey;
  let status = { mode: 'personal', pickerConfigured, binding: null, assignments: {}, queue: [], conflicts: [], imports: [], missing: [], documents: [],
    guests: [], ownerInvites: [], guestErrors: {}, fileStates: {}, authorized: false, phase: '', error: '', online: online() };

  const activeSession = () => access.mode === 'personal' && credential?.expires > Date.now() &&
    (!access.account || access.account.id === credential.account.id) ? credential : null;

  function publish(value) {
    status = { ...status, ...value, mode: access.mode, online: online(), authorized: Boolean(activeSession()), selectedAccount: access.account };
    for (const listener of listeners) listener(status);
  }
  async function refresh() {
    const selection = await store.access();
    const selectionChanged = access.mode !== selection.mode || access.account?.id !== selection.account?.id;
    access = selection;
    if (selectionChanged) publish({});
    const [stats, guests, ownerInvites] = await Promise.all([store.stats(), store.guests(), store.ownerInvites()]);
    publish({ ...stats, guests, ownerInvites });
    return status;
  }
  function authorizeAgain(error) {
    credential = undefined;
    clearTimeout(expiry);
    controller?.abort(stopped());
    publish({ error });
  }
  function authorized() {
    requireValue(online(), 'Sei offline. Le modifiche rimangono salvate su questo dispositivo.');
    const session = activeSession();
    requireValue(session, 'Collega Google Drive con l’account autorizzato per sincronizzare.');
    return session;
  }
  function report(error) {
    if (error?.name === 'AbortError') return;
    const request = error?.request ? error.request + (error.status ? ' · HTTP ' + error.status : ' · rete') +
      (error.reason ? ' · ' + error.reason : '') : '';
    const diagnostic = [status.step, request].filter(Boolean).join(' · ');
    if (diagnostic) console.warn('[Ithaca Drive]', diagnostic);
    publish({ diagnostic });
    if (error?.status === 401) authorizeAgain(error.message);
    else {
      const local = error?.name === 'QuotaExceededError' ? 'Spazio locale insufficiente. I dati già salvati restano disponibili.'
        : error instanceof RangeError ? 'Memoria insufficiente durante il trasferimento. Riprova dopo aver liberato memoria.' : null;
      publish({ error: local ?? error?.message ?? 'Sincronizzazione non riuscita.' });
    }
  }
  function archive(drive, binding, sharedFolder, signal) { return createArchive(drive, store, binding.root, binding.account.id, sharedFolder, signal); }

  async function pull(drive, remote, binding, signal, guestIds) {
    async function apply(file) {
      signal.throwIfAborted();
      const trip = file.appProperties.trip;
      if (guestIds.has(trip)) return;
      const prior = await store.operation(file.appProperties.logical);
      if (!prior) await store.receive(await remote.readOperation(file), false, binding.account.id);
    }
    async function scan() {
      const since = await drive.startToken();
      for (const file of await remote.listOperations()) await apply(file);
      return since;
    }
    let token = binding.cursor ?? await scan();
    let savedCursor = binding.cursor;
    let foldersChanged = false;
    let recovered = false;
    for (;;) {
      let page;
      try { page = await drive.changes(token); }
      catch (error) {
        if (error.status !== 410 && error.status !== 400 || recovered) throw error;
        recovered = true;
        token = await scan();
        continue;
      }
      for (const change of page.changes ?? []) {
        if (!change.removed && change.file && remote.isOperation(change.file)) await apply(change.file);
        const properties = change.file?.appProperties;
        if (properties?.archive === binding.root && ['trip', 'documents', 'images'].includes(properties.kind)) foldersChanged = true;
      }
      signal.throwIfAborted();
      const next = page.nextPageToken ?? page.newStartPageToken;
      requireValue(typeof next === 'string' && next, 'Google Drive non ha restituito un cursore valido.');
      if (next !== savedCursor) { await store.update({ cursor: next }); savedCursor = next; }
      if (!page.nextPageToken) return foldersChanged;
      token = next;
    }
  }

  const guestBinding = guest => ({ root: guest.root, account: { id: guest.accountId } });
  const guestResource = guest => ({ id: guest.folder, resourceKey: guest.resourceKey });
  async function guestArchive(session, guest, signal) {
    const drive = client(session.token, { signal, resource: guestResource(guest) });
    const folder = await verifySharedFolder(drive, guest.folder);
    requireValue(folder.appProperties.trip === guest.trip && folder.appProperties.archive === guest.root, 'Il viaggio Drive non corrisponde all’invito.');
    return archive(drive, guestBinding(guest), folder, signal);
  }

  async function syncGuests(session, guests, signal) {
    const errors = { ...status.guestErrors };
    let updated = false;
    for (const guest of guests) {
      signal.throwIfAborted();
      if (guest.legacy || guest.accountId !== session.account.id) continue;
      try {
        const remote = await guestArchive(session, guest, signal);
        for (const file of await remote.listOperations()) {
          signal.throwIfAborted();
          if (!await store.operation(file.appProperties.logical)) await store.receive(await remote.readOperation(file));
        }
        for (const item of await store.queued(guest.trip)) {
          signal.throwIfAborted();
          const op = await store.operation(item.id);
          await store.receive(await remote.push(op), true);
        }
        for (const asset of await store.uncachedFor(guest.trip)) {
          signal.throwIfAborted();
          await fetchAsset(asset.id, remote, false, asset);
        }
        delete errors[guest.trip];
        updated = true;
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        if (error.status === 401) throw error;
        errors[guest.trip] = error.message;
      }
    }
    publish({ guestErrors: errors });
    return updated;
  }

  async function fetchAsset(id, remote, force = false, known) {
    const local = await repo.getBlob(id);
    if (local) return local;
    if (transfers.has(id)) return transfers.get(id);
    const action = (async () => {
      const asset = known ?? await store.asset(id);
      requireValue(asset, 'Il documento non è ancora disponibile su Google Drive.');
      if (asset.localOnly && !force) return;
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage) && asset.size > estimate.quota - estimate.usage) {
        throw new DOMException('Spazio locale insufficiente.', 'QuotaExceededError');
      }
      const blob = await remote.fetchAsset(asset);
      await store.saveDownload(id, asset, blob);
      return blob;
    })();
    transfers.set(id, action);
    publish({ downloading: id });
    try { return await action; }
    finally { transfers.delete(id); publish({ downloading: transfers.keys().next().value }); }
  }

  async function coordinated(task) {
    if (navigator.locks?.request) return navigator.locks.request('ithaca-next:drive', { ifAvailable: true }, lock => lock ? task() : false);
    if (!await store.lease(owner)) return false;
    const renew = setInterval(() => { store.lease(owner).catch(() => controller?.abort(stopped())); }, 20_000);
    try { return await task(); }
    finally { clearInterval(renew); await store.release(owner); }
  }

  function schedule(delay = config.interval) {
    clearTimeout(timer);
    const guestOnline = status.guests.some(guest => !guest.legacy && guest.accountId === activeSession()?.account.id);
    if (online() && status.authorized && (guestOnline || status.binding?.enabled && status.binding.automatic)) {
      timer = setTimeout(() => sync(false), Math.max(delay, retryAfter - Date.now()));
    }
  }

  function sync(manual = true) {
    if (working) return working;
    clearTimeout(timer);
    wakePending = false;
    working = coordinated(async () => {
      const [binding, selection, guests] = await Promise.all([store.binding(), store.access(), store.guests()]);
      access = selection;
      const session = activeSession();
      if (!online() || !session) return false;
      const guestIds = new Set(guests.map(guest => guest.trip));
      let guestsUpdated = false;
      if (guests.some(guest => !guest.legacy && guest.accountId === session.account.id)) {
        controller = new AbortController();
        publish({ phase: 'sync' });
        try { guestsUpdated = await syncGuests(session, guests, controller.signal); }
        finally { controller = undefined; publish({ phase: '' }); }
      }
      if (!binding?.enabled || session.account.id !== binding.account.id || !manual && !binding.automatic) return guestsUpdated;
      controller = new AbortController();
      const { signal } = controller;
      const drive = client(session.token, { signal, resource: { id: binding.root, resourceKey: binding.resourceKey } });
      const remote = archive(drive, binding, undefined, signal);
      const scope = binding.account.id + '/' + binding.root;
      async function keepSelection() {
        signal.throwIfAborted();
        const now = await store.access();
        if (now.mode !== 'personal' || now.account?.id !== session.account.id) throw stopped();
      }
      publish({ phase: 'sync', error: '', diagnostic: '', step: 'Verifica archivio ITHACA' });
      try {
        if (layoutKey !== scope || manual) await verifyRoot(drive, binding.root);
        const queued = await store.queued();
        publish({ step: 'Lettura del registro remoto' });
        let foldersChanged;
        let pullError;
        try { foldersChanged = await pull(drive, remote, binding, signal, guestIds); }
        catch (error) {
          if (signal.aborted || error.status !== 403) throw error;
          // A denied change feed can coexist with write access to this archive.
          pullError = error;
        }
        const failedTrips = new Set();
        let uploadError;
        for (const item of queued) {
          await keepSelection();
          if (failedTrips.has(item.tripId)) continue;
          try {
            const op = await store.operation(item.id);
            const invite = status.ownerInvites.find(entry => entry.trip === op.tripId);
            if (invite && op.events.some(event => event.store === 'trips' && !event.after)) {
              await manageTripLink(drive, invite.folder, 'DELETE');
              await store.saveOwnerInvite(op.tripId, null);
            }
            publish({ step: 'Invio delle modifiche in attesa' });
            await store.receive(await remote.push(op, (row, sent, size) => {
              const percent = size ? Math.floor(sent * 100 / size) : 0;
              if (status.uploading?.id !== row.id || status.uploading.percent !== percent) {
                publish({ step: 'Caricamento e verifica del documento', uploading: { id: row.id, name: row.name ?? 'Copertina', percent } });
              }
            }), true);
          } catch (error) {
            if (signal.aborted || error.status === 401 || isRetryableDriveError(error)) throw error;
            failedTrips.add(item.tripId);
            uploadError ??= error;
          } finally {
            if (status.uploading) publish({ uploading: undefined });
          }
        }
        if (pullError) {
          if (uploadError) throw uploadError;
          publish({ step: 'Lettura del registro remoto' });
          throw pullError;
        }
        if (layoutKey !== scope || manual || foldersChanged) {
          publish({ step: 'Verifica della struttura Documenti' });
          const folders = await remote.reconcileFolders({ migrateAgain: manual });
          await store.refreshOwnerInvites(folders.filter(file => file.ownedByMe && directAnyonePermission(file.permissions ?? [])?.role === 'writer')
            .map(file => ({ trip: file.appProperties.trip, folder: file.id, resourceKey: file.resourceKey })), binding.account.id);
          layoutKey = scope;
        }
        if (uploadError) throw uploadError;
        const { waiting, uncached, assignments } = await store.stats();
        if (waiting) throw Object.assign(new Error('Alcune operazioni Drive attendono una revisione precedente.'), { recoverable: true });
        await store.update({ dataLast: new Date().toISOString() });
        if (binding.downloads) {
          publish({ step: 'Download e verifica dei documenti' });
          let downloadError;
          for (const asset of uncached) {
            await keepSelection();
            if (assignments[asset.tripId] !== binding.account.id) continue;
            try { await fetchAsset(asset.id, remote, false, asset); }
            catch (error) {
              if (error.status === 401 || signal.aborted) throw error;
              downloadError ??= error;
            }
          }
          if (downloadError) throw downloadError;
        }
        signal.throwIfAborted();
        await store.update({ last: new Date().toISOString() });
        consecutiveErrors = 0;
        retryAfter = 0;
        return true;
      } finally { controller = undefined; publish({ phase: '', uploading: undefined }); }
    }).catch(async error => {
      await report(error);
      if (error.name !== 'AbortError' && online()) {
        retryAfter = wakePending ? 0 : Date.now() + Math.min(300_000, 2_000 * 2 ** Math.min(8, consecutiveErrors++));
      }
      return false;
    }).finally(async () => {
      publish({ step: '' });
      await refresh().catch(report);
      working = undefined;
      schedule(wakePending ? 100 : retryAfter > Date.now() ? 0 : config.interval);
    });
    return working;
  }

  async function connect({ switchAccount = false } = {}) {
    requireValue(online(), 'Serve una connessione Internet per autorizzare Google Drive.');
    requireValue(!working, 'Attendi il completamento della sincronizzazione in corso.');
    publish({ phase: 'auth', error: '', diagnostic: '', step: 'Autorizzazione Google', account: undefined, roots: undefined, preview: undefined, storageQuota: undefined });
    try {
      const previous = access.account ?? status.binding?.account;
      const token = await authorize({ hint: switchAccount ? undefined : previous?.email });
      const drive = client(token.token, {});
      publish({ step: 'Verifica dell’account Google' });
      const { user, storageQuota } = await drive.about();
      requireValue(user?.permissionId && user?.emailAddress, 'Impossibile verificare l’identità dell’account Google.');
      const account = { id: user.permissionId, email: user.emailAddress };
      requireValue(!config.expectedAccount || account.email.toLowerCase() === config.expectedAccount.toLowerCase(), 'L’account autorizzato non è quello previsto per Ithaca.');
      requireValue(switchAccount || !previous || previous.id === account.id,
        'Per usare un account Google diverso, scegli Cambia account. I dati dei due archivi restano separati.');
      await store.selectAccount(account);
      access = await store.access();
      credential = { ...token, account };
      retryAfter = 0;
      layoutKey = undefined;
      clearTimeout(expiry);
      expiry = setTimeout(() => authorizeAgain('Il token Google è scaduto. Ricollega Google Drive.'), Math.max(0, token.expires - Date.now()));
      publish({ account, storageQuota });
      publish({ step: 'Ricerca dell’archivio ITHACA' });
      const binding = await store.binding();
      try {
        if (binding) {
          const pinnedDrive = client(token.token, { resource: { id: binding.root, resourceKey: binding.resourceKey } });
          await verifyRoot(pinnedDrive, binding.root);
          await store.update({ enabled: true });
        } else {
          const roots = config.rootId ? [await verifyRoot(drive, config.rootId)] : await discover(drive);
          publish({ roots });
        }
      } catch (error) {
        if (error.status === 401) throw error;
        if (binding) await store.update({ enabled: false });
        report(error);
      }
      return true;
    } catch (error) { report(error); authorizeAgain(error.message); return false; }
    finally {
      await refresh().catch(report);
      publish({ phase: '', step: '' });
      schedule(50);
    }
  }

  async function preview(id, resourceKey) {
    requireValue(access.mode === 'personal', 'Scegli Google Drive personale nelle impostazioni avanzate.');
    const session = authorized();
    const drive = client(session.token, { resource: id && { id, resourceKey } });
    if (id) {
      const folder = await verifyRoot(drive, id);
      resourceKey = folder.resourceKey ?? resourceKey;
    }
    const trips = new Map();
    if (id) {
      const remote = createArchive(drive, store, id, session.account.id);
      for (const file of await remote.listOperations()) {
        const op = await remote.readOperation(file);
        if (!trips.has(op.tripId)) trips.set(op.tripId, []);
        trips.get(op.tripId).push(op);
      }
    }
    const details = { root: id, resourceKey, local: (await repo.snapshot()).trips.length,
      remote: [...trips.values()].filter(ops => projectTrip(ops).data.trips.length).length };
    publish({ preview: details, error: '' });
    return details;
  }
  async function bind() {
    requireValue(access.mode === 'personal', 'Scegli Google Drive personale nelle impostazioni avanzate.');
    const session = authorized();
    requireValue(status.preview && !status.binding, 'Verifica l’anteprima del primo collegamento.');
    requireValue(status.preview.local === (await repo.snapshot()).trips.length, 'L’archivio locale è cambiato. Aggiorna l’anteprima e conferma di nuovo.');
    const drive = client(session.token, { resource: status.preview.root && { id: status.preview.root, resourceKey: status.preview.resourceKey } });
    const result = await coordinated(async () => {
      let root = status.preview.root;
      if (!root) {
        const visible = await discover(drive);
        requireValue(!visible.length, 'Nel frattempo è comparso un archivio ITHACA. Ricollega Google Drive per selezionarlo.');
        root = await createArchive(drive, store, null, session.account.id).createRoot();
      } else {
        const folder = await verifyRoot(drive, root);
        if (!folder.appProperties?.ithaca) await drive.tag(root, tags('archive'));
      }
      await store.bind({ root, resourceKey: status.preview.resourceKey, account: session.account });
      return true;
    });
    requireValue(result, 'Un’altra scheda sta associando l’archivio Drive.');
    publish({ preview: null, roots: undefined });
    await refresh();
    return sync();
  }
  function awaken() {
    wakePending = true;
    retryAfter = 0;
    if (working || waking) return;
    waking = refresh().then(() => { if (!working) schedule(100); }).catch(report).finally(() => { waking = undefined; });
  }
  const connectivity = () => {
    if (!online()) { clearTimeout(timer); controller?.abort(stopped()); publish({}); return; }
    publish({});
    awaken();
  };
  const foreground = () => { if (document.visibilityState !== 'hidden') awaken(); };

  async function downloadArchive(tripId, session) {
    const guest = (await store.guests()).find(entry => entry.trip === tripId);
    if (guest) {
      requireValue(!guest.legacy && guest.accountId === session.account.id, 'Apri il nuovo invito Drive con l’account Google associato al viaggio.');
      return guestArchive(session, guest);
    }
    const binding = await store.binding();
    requireValue(binding?.enabled && session.account.id === binding.account.id && await store.ownerOf(tripId) === binding.account.id,
      'Collega l’archivio associato per scaricare il documento.');
    return archive(client(session.token, { resource: { id: binding.root, resourceKey: binding.resourceKey } }), binding);
  }

  return {
    get current() { return status; },
    shared(tripId) { return status.guests.some(guest => guest.trip === tripId) || Object.hasOwn(status.assignments, tripId); },
    guest(tripId) { return status.guests.find(guest => guest.trip === tripId); },
    ownerInvite(tripId) { return status.ownerInvites.find(invite => invite.trip === tripId); },
    canShare(tripId) { return Boolean(activeSession() && status.binding?.enabled && status.assignments[tripId] === status.binding.account.id &&
      !this.guest(tripId) && !status.imports.includes(tripId)); },
    async join(resource) {
      const session = authorized();
      const drive = client(session.token, { resource });
      const folder = await verifySharedFolder(drive, resource.id);
      const guest = { root: folder.appProperties.archive, trip: folder.appProperties.trip, folder: folder.id,
        resourceKey: folder.resourceKey ?? resource.resourceKey, accountId: session.account.id };
      await archive(drive, guestBinding(guest), folder).sharedFolders();
      await store.joinGuest(guest);
      await refresh();
      await working;
      await sync();
      if (!await store.trip(guest.trip) && status.guestErrors[guest.trip]) throw new Error(status.guestErrors[guest.trip]);
      return guest.trip;
    },
    async pickFolder(expected) {
      const session = authorized();
      const picked = await chooseDriveFolder(session.token);
      if (!picked) return null;
      requireValue(!expected || picked.id === expected, 'Seleziona la stessa cartella indicata nel link o nell’archivio associato.');
      return picked;
    },
    authorizeContents(folder) {
      return chooseDriveFolder(authorized().token, folder);
    },
    async pickArchive() {
      const binding = await store.binding();
      const picked = await this.pickFolder(binding?.root);
      if (!picked) return;
      if (!binding) return preview(picked.id, picked.resourceKey);
      const drive = client(authorized().token, { resource: picked });
      const folder = await verifyRoot(drive, picked.id);
      await store.update({ enabled: true, resourceKey: folder.resourceKey ?? picked.resourceKey });
      publish({ error: '', diagnostic: '' });
      return sync();
    },
    async invitation(tripId, method = 'GET') {
      requireValue(this.canShare(tripId) && online(), 'Collega l’account Google proprietario e torna online per gestire l’invito.');
      if (method === 'POST') {
        await sync();
        const pending = await store.queued();
        requireValue(!pending.some(item => item.tripId === tripId), status.error || 'Attendi la sincronizzazione del viaggio prima di condividerlo.');
      }
      const binding = await store.binding();
      const link = await store.link(binding.account.id + '/' + binding.root + '/' + tripId);
      if (method === 'GET' && !link?.confirmed) return null;
      requireValue(link?.confirmed && await store.trip(tripId), 'La cartella del viaggio non è ancora sincronizzata.');
      const drive = client(authorized().token);
      const folder = await verifySharedFolder(drive, link.remoteId);
      requireValue(folder.appProperties.trip === tripId && folder.appProperties.archive === binding.root, 'La cartella Drive non corrisponde al viaggio.');
      const result = await manageTripLink(drive, folder.id, method);
      await store.saveOwnerInvite(tripId, result);
      await refresh();
      return result ? { ...result, active: true } : { folder: folder.id, resourceKey: folder.resourceKey, active: false };
    },
    subscribe(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); },
    async start() {
      repo.onLocalChange(awaken);
      addEventListener('focus', foreground);
      addEventListener('pageshow', foreground);
      addEventListener('online', connectivity);
      addEventListener('offline', connectivity);
      document.addEventListener('visibilitychange', foreground);
      await store.migrate();
      await refresh();
      schedule(100);
    },
    prepare, connect, preview, bind, sync, refresh, report,
    async setMode(mode) {
      clearTimeout(timer);
      controller?.abort(stopped());
      await working;
      await store.setMode(mode);
      retryAfter = 0;
      access = await store.access();
      if (mode === 'local') authorizeAgain('');
      publish({ error: '', diagnostic: '', preview: undefined, roots: undefined, account: credential?.account,
        storageQuota: undefined });
      awaken();
    },
    async settings(value) { await store.update(value); await refresh(); schedule(100); },
    async disconnect() {
      authorizeAgain('');
      publish({ preview: undefined, roots: undefined, account: undefined, storageQuota: undefined });
      await store.update({ enabled: false });
      await refresh();
      schedule();
    },
    async probe(id) {
      requireValue(access.mode === 'personal', 'Per la prova tecnica usa un archivio personale di collaudo.');
      return runProbe(client(authorized().token, {}), id);
    },
    async acceptImports() { await store.acceptImports(); awaken(); },
    async resolve(conflict, variant) { await store.resolve(conflict, variant); awaken(); },
    async download(id) {
      const local = await repo.getBlob(id);
      if (local) return local;
      access = await store.access();
      const asset = await store.asset(id);
      requireValue(asset, 'Il documento non è ancora disponibile su Google Drive.');
      try { return await fetchAsset(id, await downloadArchive(asset.tripId, authorized()), true, asset); }
      catch (error) { await report(error); throw error; }
      finally { awaken(); }
    },
    async downloadTrip(tripId) {
      requireValue(!status.offlineTrip, 'Attendi il completamento del download in corso.');
      publish({ offlineTrip: { id: tripId, saved: 0, total: 0 } });
      try {
        const files = await store.missingDocuments(tripId);
        if (!files.length) return 0;
        access = await store.access();
        const session = authorized();
        const remote = await downloadArchive(tripId, session);
        let saved = 0;
        let failure;
        publish({ offlineTrip: { id: tripId, saved, total: files.length } });
        for (const file of files) {
          requireValue(authorized() === session, 'Ricollega Google Drive e riprova.');
          try { await fetchAsset(file.id, remote, true); saved++; }
          catch (error) {
            if (error.status === 401 || !online() || error.name === 'QuotaExceededError') throw error;
            failure ??= '«' + file.name + '» · ' + error.message;
          }
          publish({ offlineTrip: { id: tripId, saved, total: files.length } });
        }
        if (failure) throw new Error('Scaricati ' + saved + ' di ' + files.length + '. ' + failure);
        return saved;
      } catch (error) { await report(error); throw error; }
      finally { publish({ offlineTrip: undefined }); await refresh().catch(report); }
    },
    async ensureBackup(tripId) {
      const snapshot = await repo.snapshot();
      for (const row of [...snapshot.files, ...snapshot.covers]) {
        if (tripId && row.tripId !== tripId || await repo.getBlob(row.id)) continue;
        try { await this.download(row.id); }
        catch (error) { throw new Error('Backup incompleto: «' + (row.name ?? 'copertina') + '» non è disponibile localmente. ' + error.message); }
      }
    },
    async evict(id) { await store.evict(id); await refresh(); }
  };
}
