import { newId } from './model.js';

export const tripPath = (id, suffix = '') => '/trip/' + encodeURIComponent(id) + (suffix ? '/' + suffix : '');
export function withQuery(path, values) {
  const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== ''));
  return path + (query.size ? '?' + query : '');
}

export function readRoute(hash) {
  if (hash.startsWith('#invite=') || hash.startsWith('#/invite?token=')) hash = '#/invite?legacy=1';
  if (hash.startsWith('#share=')) {
    const invite = new URLSearchParams(hash.slice(1));
    hash = '#' + withQuery('/invite', { folder: invite.get('share'), key: invite.get('key') });
  }
  const raw = hash.startsWith('#/') ? hash.slice(1) : '/';
  const [path, ...query] = raw.split('?');
  let parts;
  try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); }
  catch { parts = ['invalid']; }
  return { raw, path, parts, query: new URLSearchParams(query.join('?')), tripId: parts[0] === 'trip' ? parts[1] : null };
}

export function createRouter({ render, permit }) {
  const scroll = new Map();
  const opened = new URL(location.href);
  let initial = location.hash;
  if (!initial && opened.searchParams.has('state')) {
    try {
      const state = JSON.parse(opened.searchParams.get('state'));
      const id = state.ids?.[0];
      if (state.action === 'open' && typeof id === 'string') {
        initial = '#' + withQuery('/invite', { folder: id, key: state.resourceKeys?.[id] });
      }
    } catch { /* An invalid Drive launch state leaves the homepage available. */ }
    opened.searchParams.delete('state');
  }
  let current = readRoute(initial);
  let state = history.state?.ithacaRoute ? history.state : { ithacaRoute: newId(), position: 0 };
  opened.hash = current.raw;
  history.replaceState(state, '', opened);
  history.scrollRestoration = 'manual';
  let restore = false;
  let started = false;

  function display(top = 0) {
    render(current, state);
    window.scrollTo(0, top);
  }
  function visit(path, label, { replace = false, preserve = false, keepBack = false, reset = false } = {}) {
    if (path === current.raw && !reset) return;
    if (!permit()) return;
    scroll.set(state.ithacaRoute, window.scrollY);
    const former = state;
    state = reset ? { ithacaRoute: newId(), position: state.position } : replace ? state : {
      ithacaRoute: newId(), position: state.position + 1,
      from: keepBack ? state.from : current.raw,
      fromLabel: keepBack ? state.fromLabel : label,
      backPosition: keepBack ? state.backPosition : state.position
    };
    history[replace ? 'replaceState' : 'pushState'](state, '', '#' + path);
    current = readRoute('#' + path);
    display(preserve ? scroll.get(former.ithacaRoute) ?? 0 : 0);
  }
  const onHistory = () => {
    if (!started) return;
    const next = history.state;
    const route = readRoute(location.hash);
    if (next?.ithacaRoute === state.ithacaRoute && route.raw === current.raw) return;
    if (!restore && !permit()) {
      if (next?.ithacaRoute && next.position !== state.position) {
        restore = true;
        history.go(state.position - next.position);
      } else {
        history.replaceState(state, '', '#' + current.raw);
      }
      return;
    }
    if (restore) { restore = false; return; }
    scroll.set(state.ithacaRoute, window.scrollY);
    state = next?.ithacaRoute ? next : { ithacaRoute: newId(), position: state.position + 1 };
    if (!next?.ithacaRoute) history.replaceState(state, '');
    current = route;
    display(scroll.get(state.ithacaRoute) ?? 0);
  };
  addEventListener('popstate', onHistory);
  addEventListener('hashchange', onHistory);
  return {
    start() { started = true; display(); },
    get current() { return current; },
    get state() { return state; },
    visit,
    back(fallback) {
      if (!permit()) return;
      if (state.from && state.backPosition < state.position) history.go(state.backPosition - state.position);
      else visit(fallback, null, { replace: true, reset: true });
    },
    updateQuery(values) {
      const path = withQuery(current.path, { ...Object.fromEntries(current.query), ...values });
      history.replaceState(state, '', '#' + path);
      current = readRoute('#' + path);
    }
  };
}
