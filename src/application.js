import { openDatabase, createRepository, storageMessage, subscribe } from './db.js';
import { createRouter, tripPath } from './router.js';
import { tripData } from './projections.js';
import { el, icon, nav, action, iconNav, title, empty } from './ui.js';
import { home, tripEditor, summary, tripMenu, sections, infoUrl } from './views/trips.js';
import { categoriesHome, categoryView, quickNotes, notesSummary, checklist } from './views/notes.js';
import { itemEditor, itemDetail } from './views/items.js';
import { itineraryHome, overview, planning } from './views/itinerary.js';
import { expenses } from './views/expenses.js';
import { documents, viewer } from './views/documents.js';
import { search } from './views/search.js';
import { settings, suggestions, backups } from './views/settings.js';
import { setupPwa } from './pwa.js';
import { createSyncEngine } from './sync/engine.js';
import { driveSettings, driveIndicator, driveReconnect } from './views/drive.js';
import { invitationView, shareTrip } from './views/invites.js';

const main = document.querySelector('#main');
const header = document.querySelector('#header');
const navigation = document.querySelector('#navigation');
const message = document.querySelector('#toast');
let repo;
let sync;
let snapshot;
let currentLabel = 'I miei viaggi';
let dirty = false;
let busyForm;
let generation = 0;
let cleanup = [];
let toastTimer;
let pendingChanges = false;
let dataRevision = 0;
let snapshotRequest = 0;
let appliedRequest = 0;
let updatingView = false;
let projection;
const router = createRouter({ render: () => render(), permit: permitNavigation });
const pwa = setupPwa({ banner: document.querySelector('#update'), dirty: () => dirty || Boolean(busyForm?.dataset.busy),
  redraw: () => { if (repo && snapshot && !dirty && router.current.path === '/settings') redraw(); }, toast });

function toast(text) {
  clearTimeout(toastTimer);
  message.textContent = text;
  message.classList.add('visible');
  toastTimer = setTimeout(() => message.classList.remove('visible'), 4100);
}
function setDirty(value) {
  dirty = value;
  pwa.show();
}
function permitNavigation() {
  if (pwa.applying()) return false;
  if (busyForm?.dataset.busy) return false;
  if (dirty && !window.confirm('Uscire senza salvare le modifiche?')) return false;
  setDirty(false);
  return true;
}
addEventListener('beforeunload', event => {
  if (!dirty && !busyForm?.dataset.busy) return;
  event.preventDefault();
  event.returnValue = '';
});

document.querySelector('.skip').addEventListener('click', event => { event.preventDefault(); main.focus(); });
document.addEventListener('click', event => {
  const anchor = event.target.closest('a[data-nav]');
  if (!anchor || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  router.visit(anchor.getAttribute('href').slice(1), currentLabel);
});
document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('details.menu[open]')) if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const open = document.querySelector('details.menu[open]');
  if (open) { open.open = false; open.querySelector('summary').focus(); }
});

async function refresh() {
  const request = ++snapshotRequest;
  const revision = dataRevision;
  const next = await repo.snapshot();
  if (request < appliedRequest) return;
  appliedRequest = request;
  snapshot = next;
  projection = undefined;
  pendingChanges = revision !== dataRevision;
}
async function run(fn, rejected) {
  try { return await fn(); }
  catch (error) { rejected?.(); toast(storageMessage(error)); }
}
function redraw(key) {
  const focus = document.activeElement;
  const focusKey = key ?? focus?.dataset?.focus;
  const start = focus?.selectionStart;
  const end = focus?.selectionEnd;
  const top = window.scrollY;
  const noteDraft = dirty ? main.querySelector('[data-focus=quick-note]')?.value : undefined;
  render(false);
  const noteInput = noteDraft == null ? null : main.querySelector('[data-focus=quick-note]');
  if (noteInput) noteInput.value = noteDraft;
  window.scrollTo(0, top);
  const next = focusKey ? [...main.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === focusKey) : null;
  if (next) {
    next.focus({ preventScroll: true });
    if (!key && start != null && typeof next.setSelectionRange === 'function') {
      try { next.setSelectionRange(start, end); } catch { /* control has no text selection */ }
    }
  }
}

function context(route, trip, token) {
  const isActive = () => token === generation;
  if (trip && projection?.id !== trip.id) projection = { id: trip.id, data: tripData(snapshot, trip.id) };
  return {
    trip, data: trip ? projection.data : null,
    get snapshot() { return snapshot; },
    get route() { return router.current; },
    repo, sync, refresh, redraw, toast, run, active: isActive,
    sharedDeletion: id => sync.shared(id) ? ' L’eliminazione verrà sincronizzata sugli altri dispositivi collegati.' : '',
    formError: error => new Error(storageMessage(error)),
    cleanup: fn => { if (isActive()) cleanup.push(fn); else fn(); },
    objectURL: blob => {
      const url = URL.createObjectURL(blob);
      if (isActive()) cleanup.push(() => URL.revokeObjectURL(url));
      else URL.revokeObjectURL(url);
      return url;
    },
    coverImage(assetId) {
      const img = el('img', { class: 'cover-image', alt: '', 'aria-hidden': 'true' });
      repo.getBlob(assetId).then(blob => { if (blob && isActive()) img.src = this.objectURL(blob); }).catch(() => {});
      return img;
    },
    query: values => router.updateQuery(values),
    go: (path, { label = currentLabel, ...options } = {}) => router.visit(path, label, options),
    back: path => router.back(path),
    markDirty: () => setDirty(true),
    clean() { setDirty(false); busyForm = undefined; },
    watchForm(form) {
      busyForm = form;
      form.addEventListener('input', () => setDirty(true));
      form.addEventListener('change', () => setDirty(true));
    },
    async saved(text, fallback, direct) {
      this.clean();
      await refresh();
      if (!router.state.from && direct) router.visit(direct, null, { replace: true, reset: true });
      else router.back(fallback);
      toast(text);
    },
    canInstall: pwa.canInstall, install: pwa.install
  };
}

function routeView(ctx, parts) {
  if (!parts.length) return home(ctx);
  if (parts[0] === 'invite' && parts.length === 1) return invitationView(ctx);
  if (parts[0] === 'new-trip' && parts.length === 1) return tripEditor(ctx);
  if (parts[0] === 'settings') {
    if (parts.length === 1) return settings(ctx);
    if (parts[1] === 'drive' && parts.length === 2) return driveSettings(ctx);
    if (parts[1] === 'backup' && parts.length === 2) return backups(ctx);
    if (parts[1] === 'categories' && parts.length === 2) return suggestions(ctx);
  }
  if (!ctx.trip) return missing('/');
  const [, id, section, detail, last] = parts;
  const fallback = tripPath(id);
  if (!section) return summary(ctx, notesSummary(ctx));
  if (section === 'edit' && parts.length === 3) return tripEditor(ctx, ctx.trip);
  if (section === 'notes') {
    if (!detail || detail === 'quick' && !last) return quickNotes(ctx);
    if (detail === 'categories' && !last) return categoriesHome(ctx);
    if (detail === 'todo' && !last) return checklist(ctx);
    const category = detail === 'category' && ctx.data.category(last);
    if (category && parts.length === 5) return categoryView(ctx, category);
  }
  if (section === 'info') {
    if (detail === 'new' && !last) {
      if (ctx.route.query.has('note') && !ctx.data.notes.some(row => row.id === ctx.route.query.get('note'))) return missing(tripPath(id, 'notes'));
      return itemEditor(ctx);
    }
    const item = ctx.data.item(detail);
    if (item && last === 'edit' && parts.length === 5) return itemEditor(ctx, item);
    if (item && !last) return itemDetail(ctx, item);
  }
  if (section === 'itinerary') {
    if (!detail) return itineraryHome(ctx);
    if (detail === 'overview' && !last) return overview(ctx);
    if (detail === 'planning' && !last) return planning(ctx);
  }
  if (section === 'expenses' && !detail) return expenses(ctx);
  if (section === 'documents') {
    if (!detail) return documents(ctx);
    const item = detail === 'item' && ctx.data.item(last);
    if (item && parts.length === 5) return documents(ctx, item);
    const file = !last && ctx.data.files.find(row => row.id === detail);
    if (file) return viewer(ctx, file);
  }
  if (section === 'search' && !detail) return search(ctx);
  return missing(fallback);
}

function missing(path) {
  return ['Pagina non disponibile', el('div', { class: 'stack' }, title('Pagina non disponibile'),
    empty('Il contenuto potrebbe essere stato rimosso.', null, nav('Torna ai viaggi', path, { class: 'button primary' })))];
}

function render(focus = true) {
  cleanup.splice(0).forEach(fn => fn());
  const token = ++generation;
  const route = router.current;
  const { parts, tripId } = route;
  const trip = tripId && snapshot.trips.find(row => row.id === tripId);
  const ctx = context(route, trip, token);
  const section = parts[2];
  const tab = Boolean(trip && (parts.length === 3 && sections.some(([key]) => key === section) ||
    section === 'notes' && parts[3] === 'quick' && parts.length === 4));
  const homePage = !parts.length && !route.query.has('past');
  const overviewPage = trip && parts.length === 2;
  busyForm = undefined;
  let view;
  try { view = routeView(ctx, parts); }
  catch (error) {
    console.error(error);
    view = ['Pagina non disponibile', empty('Impossibile aprire questa pagina', storageMessage(error), nav('Torna ai viaggi', '/'))];
  }
  [currentLabel] = view;
  const brand = nav([el('img', { class: 'brand-mark', src: './assets/icon-512.png', width: 36, height: 36, alt: '' }),
    el('span', { class: 'wordmark' }, 'ithaca.')], '/',
    { class: 'brand', ariaLabel: 'Ithaca, I miei viaggi' });
  const backTarget = () => {
    if (overviewPage || !trip && parts.length < 2) return ['/','I miei viaggi'];
    if (parts[0] === 'settings') return ['/settings', 'Impostazioni'];
    if (!trip) return ['/', 'I miei viaggi'];
    if (tab || section === 'edit' || section === 'search') return [tripPath(trip.id), 'Riepilogo'];
    if (section === 'notes' && parts[3] === 'category') return [tripPath(trip.id, 'notes/categories'), 'Categorie e informazioni'];
    if (section === 'notes' || section === 'info' && parts[3] === 'new') return [tripPath(trip.id, 'notes'), 'Note'];
    if (section === 'info' && parts[4] === 'edit') return [infoUrl(trip.id, parts[3]), 'Informazione'];
    if (section === 'itinerary') return [tripPath(trip.id, 'itinerary'), 'Itinerario'];
    if (section === 'documents') return [tripPath(trip.id, 'documents'), 'Documenti'];
    return trip ? [tripPath(trip.id), 'Riepilogo'] : ['/', 'I miei viaggi'];
  };
  const [fallback, fallbackLabel] = backTarget();
  const label = overviewPage ? 'I miei viaggi' : router.state.fromLabel || fallbackLabel;
  const back = action(el('span', { class: 'back-label' }, label), () => overviewPage ? ctx.go('/') : ctx.back(fallback),
    { class: 'plain back', icon: 'arrow', ariaLabel: 'Indietro a ' + label });
  const reconnect = route.path !== '/settings/drive' && driveReconnect(ctx);
  const share = overviewPage && action(el('span', { class: 'trip-share-label' }, 'Condividi viaggio'),
    () => ctx.run(() => shareTrip(ctx, trip)), { class: 'secondary trip-share', icon: 'share', ariaLabel: 'Condividi viaggio', title: 'Condividi viaggio' });
  const right = trip ? [iconNav('search', 'Cerca nel viaggio', tripPath(trip.id, 'search')),
    overviewPage && driveIndicator(ctx, trip.id), reconnect, share, overviewPage && tripMenu(ctx, trip, true)]
    : homePage ? [driveIndicator(ctx), reconnect, iconNav('settings', 'Impostazioni', '/settings')] : [reconnect];
  header.replaceChildren(el('div', { class: 'header-inner' }, homePage ? brand : back,
    !homePage && el('div', { class: 'header-brand' }, brand), el('div', { class: 'header-actions' }, right)));
  main.classList.toggle('has-tabs', tab);
  main.replaceChildren(view[1]);
  navigation.replaceChildren(...(tab ? [el('nav', { class: 'tabs', 'aria-label': 'Navigazione viaggio' },
    el('div', { class: 'tabs-inner' }, [['', 'Riepilogo', 'compass'], ...sections].map(([key, text, symbol]) =>
      nav(el('span', {}, text), tripPath(trip.id, key), { class: 'tab', icon: symbol, iconSize: 20, current: key === section, tab: true }))))] : []));
  document.title = currentLabel + ' · Ithaca Next';
  if (focus) main.focus({ preventScroll: true });
}

function unavailable(text, retry = false) {
  navigation.replaceChildren();
  main.replaceChildren(el('div', { class: 'stack narrow' }, title('Archivio locale'),
    empty('Impossibile accedere ai viaggi', text, retry && action('Ricarica Ithaca', () => location.reload(), { class: 'primary' }))));
}

function startDrive() {
  const root = document.documentElement;
  root.dataset.ithacaSyncStartup = 'starting';
  const timer = setTimeout(() => console.warn('[Ithaca avvio] Stato Drive ancora in attesa'), 12_000);
  Promise.resolve().then(() => sync.start()).then(() => {
    root.dataset.ithacaSyncStartup = 'ready';
    if ((sync.current.binding || sync.current.guests.length) && !dirty && !busyForm?.dataset.busy && !document.querySelector('dialog[open]') &&
        !router.current.path.startsWith('/settings')) redraw();
  }).catch(error => {
    root.dataset.ithacaSyncStartup = 'failed';
    console.warn('[Ithaca avvio] Stato Drive non disponibile', error?.name);
    sync.report(error);
  }).finally(() => clearTimeout(timer));
}

function refreshChangedView() {
  const blocked = () => dirty || busyForm?.dataset.busy || document.querySelector('dialog[open]');
  if (!pendingChanges || updatingView || blocked()) return;
  updatingView = true;
  run(async () => {
    await refresh();
    if (pendingChanges || blocked()) return true;
    if (router.current.path === '/settings/drive') await sync.refresh();
    else if (router.current.path !== '/settings/backup') redraw();
    return true;
  }).then(ok => {
    updatingView = false;
    if (ok) refreshChangedView();
  });
}

export async function start(phase) {
  let step = 'indexeddb';
  const mark = (name, details) => { step = name; phase(name, details); };
  try {
    mark('indexeddb');
    const db = await openDatabase({
      blocked: () => {
        mark('blocked');
        console.warn('[Ithaca avvio] Migrazione in attesa della chiusura di altre connessioni IndexedDB');
        unavailable('Chiudi le altre schede di Ithaca Next per completare l’aggiornamento dell’archivio.');
      },
      upgrading: (from, to) => mark('migration', { from, to }),
      versionChanged: () => {
        if (dirty) toast('L’archivio è stato aggiornato in un’altra scheda. Copia eventuali modifiche prima di ricaricare.');
        else unavailable('L’archivio è stato aggiornato in un’altra scheda.', true);
      }
    });
    repo = createRepository(db);
    sync = createSyncEngine(repo);
    mark('snapshot');
    await refresh();
    mark('render');
    router.start();
    mark('ready');
    subscribe(() => {
      dataRevision++;
      pendingChanges = true;
      refreshChangedView();
    });
    addEventListener('focus', refreshChangedView);
  } catch (error) {
    console.warn('[Ithaca avvio] Archivio locale non disponibile', step, error?.name);
    mark('failed');
    unavailable(storageMessage(error), true);
    return;
  }
  startDrive();
}
