import { newId } from './model.js';

export const tripPath = (id, suffix = '') => '/trip/' + encodeURIComponent(id) + (suffix ? '/' + suffix : '');
export function withQuery(path, values) {
  const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== ''));
  return path + (query.size ? '?' + query : '');
}

export function readRoute(hash) {
  if (hash.startsWith('#invite=')) hash = '#/invite?token=' + encodeURIComponent(hash.slice(8));
  const raw = hash.startsWith('#/') ? hash.slice(1) : '/';
  const [path, ...query] = raw.split('?');
  let parts;
  try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); }
  catch { parts = ['invalid']; }
  return { raw, path, parts, query: new URLSearchParams(query.join('?')), tripId: parts[0] === 'trip' ? parts[1] : null };
}

export function createRouter({ render, permit }) {
  const scroll = new Map();
  let current = readRoute(location.hash);
  let state = history.state?.ithacaRoute ? history.state : { ithacaRoute: newId(), position: 0 };
  history.replaceState(state, '', '#' + current.raw);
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
