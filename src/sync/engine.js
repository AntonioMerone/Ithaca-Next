import { newId, requireValue } from '../model.js';
import { config } from './config.js';
import { createDriveClient } from './drive-client.js';
import { loadIdentity, requestDriveToken } from './google-auth.js';
import { createArchive, discover, runProbe, tags, verifyRoot, verifySharedFolder } from './archive.js';
import { assetStores, projectTrip } from './operations.js';
import { chooseDriveFolder, pickerConfigured } from './google-picker.js';
import { directAnyonePermission, manageTripLink } from './sharing.js';

const online = () => navigator.onLine !== false;
const stopped = () => new DOMException('Sincronizzazione interrotta.', 'AbortError');
const reconnectMessage = 'Ricollega Google Drive';

export function createSyncEngine(repo, { authorize = requestDriveToken, prepare = loadIdentity, client = createDriveClient } = {}) {
  const store = repo.sync;
  const listeners = new Set();
  const transfers = new Map();
  const rejectedSessions = new WeakMap();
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
  let verifiedScope;
  let connecting = false;
  let startup;
  let refreshRevision = 0;
  let statusTimer;
  let status = { mode: 'personal', pickerConfigured, binding: null, assignments: {}, queue: [], conflicts: [], imports: [], missing: [], documents: [],
    guests: [], ownerInvites: [], guestErrors: {}, fileStates: {}, authorized: false, reconnectRequired: false,
    phase: '', error: '', online: online() };

  const activeSession = () => access.mode === 'personal' && credential?.expires > Date.now() &&
    (!access.account || access.account.id === credential.account.id) ? credential : null;

  function publish(value) {
    const updated = { ...status, ...value };
    const authorized = Boolean(activeSession());
    const reconnectRequired = access.mode === 'personal' && !authorized &&
      Boolean(updated.binding || updated.guests.some(guest => !guest.legacy));
    status = { ...updated, mode: access.mode, online: online(), authorized, reconnectRequired, selectedAccount: access.account };
    for (const listener of listeners) {
      try { listener(status); }
      catch (error) { console.warn('[Ithaca Drive] Aggiornamento interfaccia non riuscito', error?.name); }
    }
  }
  async function refresh() {
    const revision = ++refreshRevision;
    const { selection, ...stats } = await store.stats();
    if (revision !== refreshRevision) return status;
    access = selection;
    publish(stats);
    return status;
  }
  function authorizeAgain(error, session = credential) {
    if (session !== credential) return;
    credential = undefined;
    clearTimeout(expiry);
    clearTimeout(timer);
    controller?.abort(stopped());
    publish({ error });
  }
  function checkExpiry(session = credential) {
    if (session && session.expires <= Date.now()) authorizeAgain(reconnectMessage, session);
  }
  function trackExpiry(session) {
    clearTimeout(expiry);
    expiry = setTimeout(() => {
      if (session !== credential) return;
      if (session.expires > Date.now()) trackExpiry(session);
      else checkExpiry(session);
    }, Math.min(2_147_483_647, Math.max(0, session.expires - Date.now())));
  }
  function authorized() {
    requireValue(online(), 'Sei offline. Le modifiche rimangono salvate su questo dispositivo.');
    checkExpiry();
    const session = activeSession();
    requireValue(session, status.reconnectRequired ? reconnectMessage : 'Collega Google Drive con l’account autorizzato per sincronizzare.');
    return session;
  }
  async function sessionRequest(session, action) {
    try { return await action(session); }
    catch (error) {
      if (error?.status === 401) {
        if (session !== credential) throw stopped();
        rejectedSessions.set(error, session);
      }
      throw error;
    }
  }
  function failureInfo(error, step, document) {
    const request = error?.request ? error.request + (error.status ? ' · HTTP ' + error.status : ' · rete') +
      (error.reason ? ' · ' + error.reason : '') : '';
    const message = error?.name === 'QuotaExceededError' ? 'Spazio locale insufficiente.'
      : error instanceof RangeError ? 'Memoria insufficiente durante il trasferimento.'
      : error instanceof SyntaxError ? 'Risposta o registro Drive non leggibile.'
      : error?.message ?? 'Sincronizzazione non riuscita.';
    return { id: document?.id, diagnostic: [step, request, document?.name, message].filter(Boolean).join(' · '), message };
  }
  function showFailure(failure) {
    publish({ diagnostic: failure.diagnostic, error: failure.message });
  }
  function refreshDuringSync() {
    if (statusTimer) return;
    statusTimer = setTimeout(() => {
      statusTimer = undefined;
      refresh().catch(report);
    }, 150);
  }
  function report(error, step = status.step, document, session = rejectedSessions.get(error) ?? credential) {
    if (error?.name === 'AbortError' || (error?.status === 401 && session !== credential)) return;
    showFailure(failureInfo(error, step, document));
    if (error?.status === 401) authorizeAgain(reconnectMessage, session);
  }
  function archive(drive, binding, sharedFolder, signal) { return createArchive(drive, store, binding.root, binding.account.id, sharedFolder, signal); }

  async function applyOperations(files, remote, skip, signal, account) {
    let failure;
    for (const file of files) {
      signal.throwIfAborted();
      if (skip.has(file.appProperties.trip)) continue;
      try {
        if (!await store.operation(file.appProperties.logical)) await store.receive(await remote.readOperation(file), false, account);
      } catch (error) {
        if (signal.aborted || error.status === 401) throw error;
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
  async function pull(drive, remote, binding, signal, guestIds) {
    async function scan() {
      const since = await drive.startToken();
      await applyOperations(await remote.listOperations(), remote, guestIds, signal, binding.account.id);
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
      const changes = page.changes ?? [];
      await applyOperations(changes.filter(change => !change.removed && change.file && remote.isOperation(change.file)).map(change => change.file),
        remote, guestIds, signal, binding.account.id);
      for (const change of changes) {
        const properties = change.file?.appProperties;
        if (properties?.archive === binding.root && ['trip', 'documents', 'images'].includes(properties.kind)) foldersChanged = true;
      }
      signal.throwIfAborted();
      const next = page.nextPageToken ?? page.newStartPageToken;
      requireValue(typeof next === 'string' && next, 'Google Drive non ha restituito un cursore valido.');
      requireValue(!page.nextPageToken || next !== token, 'Google Drive non ha fatto avanzare il cursore.');
      if (next !== savedCursor) { await store.update({ cursor: next }, binding); savedCursor = next; }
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

  async function keepSelection(session, signal) {
    signal.throwIfAborted();
    const now = await store.access();
    if (now.mode !== 'personal' || now.account?.id !== session.account.id || activeSession() !== session) throw stopped();
  }

  async function pushQueue(queue, remote, binding, session, signal, { manual, defer, beforePush }) {
    const pending = new Set(queue.map(item => item.id));
    const pendingTrips = new Set();
    let failure;
    for (const item of queue) {
      await keepSelection(session, signal);
      const op = await store.operation(item.id);
      if (!op) {
        failure = failureInfo(new Error('Operazione locale in attesa non trovata.'), 'Lettura della coda Drive');
        if (manual || !(item.retryAt > Date.now())) await store.saveFailure(item.id, [failure]);
        continue;
      }
      if (pendingTrips.has(item.tripId)) continue;
      const createsTrip = op.events.some(event => event.store === 'trips' && !event.before && event.after);
      if (createsTrip) pendingTrips.add(item.tripId);
      const availableAt = Math.max(item.notBefore ?? 0, manual ? 0 : item.retryAt ?? 0);
      if (availableAt > Date.now()) { defer(availableAt); continue; }
      if (op.events.some(event => event.parents.some(parent => pending.has(parent)))) continue;
      const files = op.events.filter(event => event.after && assetStores.includes(event.store))
        .map(event => ({ id: event.id, name: event.after.name ?? 'Copertina' }));
      publish({ step: 'Invio delle modifiche in attesa' });
      try {
        await beforePush?.(op);
        const uploaded = await remote.push(op, (row, sent, size) => {
          if (sent === null) { publish({ uploading: undefined }); return; }
          const percent = size ? Math.floor(sent * 100 / size) : 0;
          if (status.uploading?.id !== row.id || status.uploading.percent !== percent) {
            publish({ step: 'Caricamento e verifica del documento', uploading: { id: row.id, name: row.name ?? 'Copertina', percent } });
          }
        });
        await keepSelection(session, signal);
        await store.receive(uploaded, true, undefined, binding);
        pending.delete(item.id);
        pendingTrips.delete(item.tripId);
        if (files.length) refreshDuringSync();
      } catch (error) {
        if (signal.aborted || error.name === 'AbortError') throw signal.reason ?? error;
        if (error.status === 401) { report(error, status.step, files[0], session); throw error; }
        const affected = error.failures ?? (files.length ? files : [{}]).map(file => ({ ...file, error }));
        const failures = affected.map(file => failureInfo(file.error, 'Invio delle modifiche in attesa', file));
        await store.saveFailure(item.id, failures, Math.max(0, ...affected.map(file => file.error.retryAfter || 0)));
        failure = failures.at(-1);
        if (files.length) refreshDuringSync();
      } finally {
        if (status.uploading) publish({ uploading: undefined });
      }
    }
    return failure;
  }

  async function syncGuests(session, guests, signal, scheduling) {
    const errors = { ...status.guestErrors };
    let updated = false;
    for (const guest of guests) {
      signal.throwIfAborted();
      if (guest.legacy || guest.accountId !== session.account.id) continue;
      try {
        const remote = await guestArchive(session, guest, signal);
        const failure = await pushQueue(await store.queued(guest.trip), remote, guestBinding(guest), session, signal, scheduling);
        publish({ step: 'Lettura del registro condiviso' });
        await applyOperations(await remote.listOperations(), remote, new Set(), signal);
        for (const asset of await store.uncachedFor(guest.trip)) {
          signal.throwIfAborted();
          await fetchAsset(asset.id, remote, false, asset);
        }
        if (failure) { errors[guest.trip] = failure.message; publish({ diagnostic: failure.diagnostic }); }
        else if (!(await store.queued(guest.trip)).length) delete errors[guest.trip];
        updated = true;
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        if (error.status === 401) throw error;
        const failure = failureInfo(error, status.step);
        errors[guest.trip] = failure.message;
        publish({ diagnostic: failure.diagnostic });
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
    let running = true;
    const lostLease = () => { if (running) controller?.abort(stopped()); };
    const renew = setInterval(() => {
      store.lease(owner).then(held => { if (!held) lostLease(); }).catch(lostLease);
    }, 20_000);
    try { return await task(); }
    finally { running = false; clearInterval(renew); await store.release(owner); }
  }

  function schedule(delay = config.interval) {
    clearTimeout(timer);
    checkExpiry();
    const session = activeSession();
    const guestOnline = status.guests.some(guest => !guest.legacy && guest.accountId === session?.account.id);
    if (!connecting && online() && session && (guestOnline || status.binding?.enabled && status.binding.automatic)) {
      timer = setTimeout(() => sync(false), Math.max(delay, retryAfter - Date.now()));
    }
  }

  function sync(manual = true) {
    checkExpiry();
    if (working) return working;
    if (connecting) return Promise.resolve(false);
    clearTimeout(timer);
    wakePending = false;
    let deferredUntil = Infinity;
    let session;
    const scheduling = { manual, defer: at => { deferredUntil = Math.min(deferredUntil, at); } };
    working = coordinated(async () => {
      const { binding, selection, guests } = await store.syncContext();
      access = selection;
      session = activeSession();
      if (!online() || !session) return false;
      const guestIds = new Set(guests.map(guest => guest.trip));
      let guestsUpdated = false;
      if (guests.some(guest => !guest.legacy && guest.accountId === session.account.id)) {
        controller = new AbortController();
        publish({ phase: 'sync' });
        try { guestsUpdated = await syncGuests(session, guests, controller.signal, scheduling); }
        finally { controller = undefined; publish({ phase: '' }); }
      }
      if (!binding?.enabled || session.account.id !== binding.account.id || !manual && !binding.automatic) return guestsUpdated;
      controller = new AbortController();
      const { signal } = controller;
      const drive = client(session.token, { signal, resource: { id: binding.root, resourceKey: binding.resourceKey } });
      const remote = archive(drive, binding, undefined, signal);
      const scope = binding.account.id + '/' + binding.root;
      publish({ phase: 'sync', step: 'Verifica archivio ITHACA' });
      try {
        if (verifiedScope !== scope || manual) {
          verifiedScope = undefined;
          await verifyRoot(drive, binding.root);
          verifiedScope = scope;
        }
        const queued = await store.queued(undefined, session.account.id);
        async function beforePush(op) {
          const invite = status.ownerInvites.find(entry => entry.trip === op.tripId);
          if (invite && op.events.some(event => event.store === 'trips' && !event.after)) {
            await manageTripLink(drive, invite.folder, 'DELETE');
            await store.saveOwnerInvite(op.tripId, null);
          }
        }
        const failure = await pushQueue(queued, remote, binding, session, signal, { ...scheduling, beforePush });
        publish({ step: 'Lettura del registro remoto' });
        const foldersChanged = await pull(drive, remote, binding, signal, guestIds);
        if (layoutKey !== scope || manual || foldersChanged) {
          publish({ step: 'Verifica della struttura Documenti' });
          const folders = await remote.reconcileFolders({ migrateAgain: manual });
          await store.refreshOwnerInvites(folders.filter(file => file.ownedByMe && directAnyonePermission(file.permissions ?? [])?.role === 'writer')
            .map(file => ({ trip: file.appProperties.trip, folder: file.id, resourceKey: file.resourceKey })), binding.account.id);
          layoutKey = scope;
        }
        if (failure) showFailure(failure);
        const { waiting, uncached } = await store.downloadPlan(binding.account.id, binding.downloads);
        if (waiting) throw Object.assign(new Error('Alcune operazioni Drive attendono una revisione precedente.'), { recoverable: true });
        await store.update({ dataLast: new Date().toISOString() }, binding);
        if (binding.downloads) {
          publish({ step: 'Download e verifica dei documenti' });
          let downloadError;
          for (const asset of uncached) {
            await keepSelection(session, signal);
            try { await fetchAsset(asset.id, remote, false, asset); }
            catch (error) {
              if (error.status === 401 || signal.aborted) throw error;
              downloadError ??= error;
            }
          }
          if (downloadError) throw downloadError;
        }
        await keepSelection(session, signal);
        const remaining = await store.queued(undefined, session.account.id);
        if (remaining.length) return false;
        await store.update({ last: new Date().toISOString() }, binding);
        publish({ error: '' });
        consecutiveErrors = 0;
        retryAfter = 0;
        return true;
      } finally { controller = undefined; publish({ phase: '', uploading: undefined }); }
    }).catch(async error => {
      report(error, status.step, undefined, session);
      if (error.name !== 'AbortError' && error.status !== 401 && online()) {
        retryAfter = wakePending ? 0 : Date.now() + Math.min(300_000, 2_000 * 2 ** Math.min(8, consecutiveErrors++));
      }
      return false;
    }).finally(async () => {
      clearTimeout(statusTimer);
      statusTimer = undefined;
      publish({ step: '' });
      await refresh().catch(report);
      working = undefined;
      const retries = status.queue.filter(item => status.assignments[item.tripId] === activeSession()?.account.id ||
        status.guests.some(guest => guest.trip === item.tripId && guest.accountId === activeSession()?.account.id));
      const now = Date.now();
      const delay = retries.reduce((next, item) => item.retryAt > now ? Math.min(next, item.retryAt - now) : next,
        Math.min(config.interval, Math.max(100, deferredUntil - now)));
      schedule(wakePending ? 100 : retryAfter > Date.now() ? 0 : delay);
    });
    return working;
  }

  async function connect({ switchAccount = false } = {}) {
    requireValue(online(), 'Serve una connessione Internet per autorizzare Google Drive.');
    checkExpiry();
    const current = activeSession();
    if (!switchAccount && current && status.binding?.enabled) { awaken(); return true; }
    requireValue(!connecting && (!working || !current), 'Attendi il completamento della sincronizzazione in corso.');
    connecting = true;
    clearTimeout(timer);
    publish({ phase: 'auth', error: '', diagnostic: '', step: 'Autorizzazione Google', account: undefined, roots: undefined, preview: undefined, storageQuota: undefined });
    try {
      const previous = access.account ?? status.binding?.account;
      const token = !switchAccount && current ? current : await authorize({ hint: switchAccount ? undefined : previous?.email });
      await working;
      const drive = client(token.token, {});
      publish({ step: 'Verifica dell’account Google' });
      const { user, storageQuota } = await drive.about();
      requireValue(user?.permissionId && user?.emailAddress, 'Impossibile verificare l’identità dell’account Google.');
      const account = { id: user.permissionId, email: user.emailAddress };
      requireValue(!config.expectedAccount || account.email.toLowerCase() === config.expectedAccount.toLowerCase(), 'L’account autorizzato non è quello previsto per Ithaca.');
      requireValue(switchAccount || !previous || previous.id === account.id,
        'Per usare un account Google diverso, scegli Cambia account. I dati dei due archivi restano separati.');
      requireValue(token.expires > Date.now(), 'L’autorizzazione ricevuta da Google è già scaduta.');
      await store.selectAccount(account);
      access = await store.access();
      credential = { ...token, account };
      retryAfter = 0;
      consecutiveErrors = 0;
      layoutKey = undefined;
      verifiedScope = undefined;
      trackExpiry(credential);
      publish({ account, storageQuota });
      publish({ step: 'Ricerca dell’archivio ITHACA' });
      const binding = await store.binding();
      try {
        if (binding) {
          const pinnedDrive = client(token.token, { resource: { id: binding.root, resourceKey: binding.resourceKey } });
          await sessionRequest(credential, () => verifyRoot(pinnedDrive, binding.root));
          verifiedScope = binding.account.id + '/' + binding.root;
          await store.update({ enabled: true }, binding);
        } else {
          const roots = await sessionRequest(credential, async () => config.rootId ? [await verifyRoot(drive, config.rootId)] : discover(drive));
          publish({ roots });
        }
      } catch (error) {
        if (error.status === 401) throw error;
        report(error);
      }
      return true;
    } catch (error) {
      if (error.status === 401 && !rejectedSessions.has(error) && switchAccount && current === credential) {
        showFailure({ ...failureInfo(error, status.step), message: 'Impossibile autorizzare il nuovo account Google.' });
      } else report(error);
      return false;
    }
    finally {
      await refresh().catch(report);
      connecting = false;
      publish({ phase: '', step: '' });
      schedule(50);
    }
  }

  async function preview(id, resourceKey) {
    requireValue(access.mode === 'personal', 'Scegli Google Drive personale nelle impostazioni avanzate.');
    const session = authorized();
    const drive = client(session.token, { resource: id && { id, resourceKey } });
    if (id) {
      const folder = await sessionRequest(session, () => verifyRoot(drive, id));
      resourceKey = folder.resourceKey ?? resourceKey;
    }
    const trips = new Map();
    if (id) {
      const remote = createArchive(drive, store, id, session.account.id);
      for (const file of await sessionRequest(session, () => remote.listOperations())) {
        const op = await sessionRequest(session, () => remote.readOperation(file));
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
    const result = await sessionRequest(session, () => coordinated(async () => {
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
    }));
    requireValue(result, 'Un’altra scheda sta associando l’archivio Drive.');
    publish({ preview: null, roots: undefined });
    await refresh();
    return sync();
  }
  function awaken() {
    checkExpiry();
    wakePending = true;
    retryAfter = 0;
    if (waking) return;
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
      const folder = await sessionRequest(session, () => verifySharedFolder(drive, resource.id));
      const guest = { root: folder.appProperties.archive, trip: folder.appProperties.trip, folder: folder.id,
        resourceKey: folder.resourceKey ?? resource.resourceKey, accountId: session.account.id };
      await sessionRequest(session, () => archive(drive, guestBinding(guest), folder).sharedFolders());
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
      const session = authorized();
      const drive = client(session.token, { resource: picked });
      const folder = await sessionRequest(session, () => verifyRoot(drive, picked.id));
      await store.update({ enabled: true, resourceKey: folder.resourceKey ?? picked.resourceKey }, binding);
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
      const session = authorized();
      const drive = client(session.token);
      const folder = await sessionRequest(session, () => verifySharedFolder(drive, link.remoteId));
      requireValue(folder.appProperties.trip === tripId && folder.appProperties.archive === binding.root, 'La cartella Drive non corrisponde al viaggio.');
      const result = await sessionRequest(session, () => manageTripLink(drive, folder.id, method));
      await store.saveOwnerInvite(tripId, result);
      await refresh();
      return result ? { ...result, active: true } : { folder: folder.id, resourceKey: folder.resourceKey, active: false };
    },
    subscribe(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); },
    start() {
      return startup ??= (async () => {
        await store.migrate();
        await refresh();
        repo.onLocalChange(awaken);
        addEventListener('focus', foreground);
        addEventListener('pageshow', foreground);
        addEventListener('online', connectivity);
        addEventListener('offline', connectivity);
        document.addEventListener('visibilitychange', foreground);
        schedule(100);
      })().catch(error => { startup = undefined; throw error; });
    },
    prepare, connect, preview, bind, sync, refresh, report,
    async retry() { await working; return sync(); },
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
      return sessionRequest(authorized(), session => runProbe(client(session.token, {}), id));
    },
    async acceptImports() { await store.acceptImports(); awaken(); },
    async resolve(conflict, variant) { await store.resolve(conflict, variant); awaken(); },
    async download(id) {
      const local = await repo.getBlob(id);
      if (local) return local;
      access = await store.access();
      const asset = await store.asset(id);
      requireValue(asset, 'Il documento non è ancora disponibile su Google Drive.');
      try {
        return await sessionRequest(authorized(), async session =>
          fetchAsset(id, await downloadArchive(asset.tripId, session), true, asset));
      }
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
          try { await sessionRequest(session, () => fetchAsset(file.id, remote, true)); saved++; }
          catch (error) {
            if (error.status === 401 || !online() || error.name === 'QuotaExceededError' || error.name === 'AbortError') throw error;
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
