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
  let automaticPaused = false;
  let status = { mode: 'personal', pickerConfigured, binding: null, assignments: {}, queue: [], conflicts: [], imports: [], missing: [], documents: [],
    guests: [], ownerInvites: [], guestErrors: {}, authorized: false, phase: '', error: '', online: online() };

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
  function archive(drive, binding, sharedFolder) { return createArchive(drive, store, binding.root, binding.account.id, sharedFolder); }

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
      }
      signal.throwIfAborted();
      const next = page.nextPageToken ?? page.newStartPageToken;
      requireValue(typeof next === 'string' && next, 'Google Drive non ha restituito un cursore valido.');
      await store.update({ cursor: next });
      if (!page.nextPageToken) return;
      token = next;
    }
  }

  const guestBinding = guest => ({ root: guest.root, account: { id: guest.accountId } });
  const guestResource = guest => ({ id: guest.folder, resourceKey: guest.resourceKey });

  async function syncGuests(session, guests, signal) {
    const errors = { ...status.guestErrors };
    let updated = false;
    for (const guest of guests) {
      signal.throwIfAborted();
      if (guest.legacy || guest.accountId !== session.account.id) continue;
      try {
        const drive = client(session.token, { signal, resource: guestResource(guest) });
        const binding = guestBinding(guest);
        const folder = await verifySharedFolder(drive, guest.folder);
        requireValue(folder.appProperties.trip === guest.trip && folder.appProperties.archive === guest.root, 'Il viaggio Drive non corrisponde all’invito.');
        const remote = archive(drive, binding, folder);
        for (const file of await remote.listOperations()) {
          signal.throwIfAborted();
          if (!await store.operation(file.appProperties.logical)) await store.receive(await remote.readOperation(file));
        }
        for (const item of await store.queued(guest.trip)) {
          signal.throwIfAborted();
          const op = await store.operation(item.id);
          await store.receive(await remote.push(op), true);
        }
        for (const id of (await store.stats()).missing) {
          signal.throwIfAborted();
          if ((await store.asset(id))?.tripId === guest.trip) await fetchAsset(id, drive, binding, false, folder);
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

  async function fetchAsset(id, drive, binding, force = false, folder) {
    const local = await repo.getBlob(id);
    if (local) return local;
    if (transfers.has(id)) return transfers.get(id);
    const action = (async () => {
      const asset = await store.asset(id);
      requireValue(asset, 'Il documento non è ancora disponibile su Google Drive.');
      if (asset.localOnly && !force) return;
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage) && asset.size > estimate.quota - estimate.usage) {
        throw new DOMException('Spazio locale insufficiente.', 'QuotaExceededError');
      }
      const blob = await archive(drive, binding, folder).fetchAsset(asset);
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
    if (online() && status.authorized && (guestOnline || !automaticPaused && status.binding?.enabled && status.binding.automatic)) {
      timer = setTimeout(() => sync(false), Math.max(delay, retryAfter - Date.now()));
    }
  }

  function sync(manual = true) {
    if (working) return working;
    working = coordinated(async () => {
      const [binding, selection, guests] = await Promise.all([store.binding(), store.access(), store.guests()]);
      access = selection;
      const session = activeSession();
      if (!online() || !session) return false;
      const guestIds = new Set(guests.map(guest => guest.trip));
      let guestsUpdated = false;
      if (guests.length) {
        controller = new AbortController();
        try { guestsUpdated = await syncGuests(session, guests, controller.signal); }
        finally { controller = undefined; }
      }
      if (!binding?.enabled || session.account.id !== binding.account.id || !manual && (!binding.automatic || automaticPaused)) return guestsUpdated;
      controller = new AbortController();
      const { signal } = controller;
      const drive = client(session.token, { signal, resource: { id: binding.root, resourceKey: binding.resourceKey } });
      const remote = archive(drive, binding);
      async function keepSelection() {
        signal.throwIfAborted();
        const now = await store.access();
        if (now.mode !== 'personal' || now.account?.id !== session.account.id) throw stopped();
      }
      publish({ phase: 'sync', error: '', diagnostic: '', step: 'Verifica archivio ITHACA' });
      try {
        await verifyRoot(drive, binding.root);
        const provisioned = new Set();
        for (const item of await store.queued()) {
          await keepSelection();
          if (provisioned.has(item.tripId)) continue;
          publish({ step: 'Creazione delle cartelle del viaggio' });
          await remote.provision(await store.operation(item.id));
          provisioned.add(item.tripId);
        }
        publish({ step: 'Lettura del registro remoto' });
        await pull(drive, remote, binding, signal, guestIds);
        for (const item of await store.queued()) {
          await keepSelection();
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
          publish({ uploading: undefined });
        }
        publish({ step: 'Verifica della struttura Documenti' });
        const folders = await remote.reconcileFolders({ migrateAgain: manual });
        await store.refreshOwnerInvites(folders.filter(file => file.ownedByMe && directAnyonePermission(file.permissions ?? [])?.role === 'writer')
          .map(file => ({ trip: file.appProperties.trip, folder: file.id, resourceKey: file.resourceKey })), binding.account.id);
        const { waiting } = await store.stats();
        if (waiting) throw Object.assign(new Error('Alcune operazioni Drive attendono una revisione precedente.'), { recoverable: true });
        await store.update({ dataLast: new Date().toISOString() });
        if (binding.downloads) {
          publish({ step: 'Download e verifica dei documenti' });
          let downloadError;
          for (const id of (await store.stats()).missing) {
            await keepSelection();
            const asset = await store.asset(id);
            if (!asset || guestIds.has(asset.tripId) || await store.ownerOf(asset.tripId) !== binding.account.id) continue;
            try { await fetchAsset(id, drive, binding); }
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
        automaticPaused = false;
        return true;
      } finally { controller = undefined; publish({ phase: '', uploading: undefined }); }
    }).catch(async error => {
      await report(error);
      if (error.name !== 'AbortError' && online()) {
        automaticPaused = !error.recoverable && !isRetryableDriveError(error);
        retryAfter = Date.now() + Math.min(300_000, config.interval * 2 ** Math.min(5, consecutiveErrors++)) * (.8 + Math.random() * .4);
      }
      return false;
    }).finally(async () => {
      working = undefined;
      publish({ step: '' });
      await refresh().catch(report);
      schedule();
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
      automaticPaused = false;
      retryAfter = 0;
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
  function awaken() { refresh().then(() => schedule(100)).catch(report); }
  const connectivity = () => { if (!online()) controller?.abort(stopped()); publish({}); awaken(); };
  const foreground = () => { if (document.visibilityState !== 'hidden') awaken(); };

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
      addEventListener('focus', awaken);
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
      automaticPaused = false;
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
      const guest = asset && (await store.guests()).find(entry => entry.trip === asset.tripId);
      const session = authorized();
      if (guest) {
        requireValue(!guest.legacy && guest.accountId === session.account.id, 'Apri il nuovo invito Drive con l’account Google associato al viaggio.');
        const drive = client(session.token, { resource: guestResource(guest) });
        const folder = await verifySharedFolder(drive, guest.folder);
        requireValue(folder.appProperties.trip === guest.trip && folder.appProperties.archive === guest.root, 'Il viaggio Drive non corrisponde all’invito.');
        return fetchAsset(id, drive, guestBinding(guest), true, folder);
      }
      const binding = await store.binding();
      requireValue(binding?.enabled && session.account.id === binding.account.id && asset && await store.ownerOf(asset.tripId) === binding.account.id,
        'Collega l’archivio associato per scaricare il documento.');
      try { return await fetchAsset(id, client(session.token, { resource: { id: binding.root, resourceKey: binding.resourceKey } }), binding, true); }
      catch (error) { await report(error); throw error; }
      finally { awaken(); }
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
