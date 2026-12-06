const svgNS = 'http://www.w3.org/2000/svg';
const icons = {
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5L16 8Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  settings: '<path d="m9 3-.8 2.4-2 .9-2.3-.6-1.6 2.8 1.6 1.8v2.4l-1.6 1.8 1.6 2.8 2.4-.5 2 .9.7 2.3h3.3l.7-2.3 2.1-.9 2.3.5 1.7-2.8-1.7-1.8v-2.4L19 8.5l-1.7-2.8-2.3.6-2.1-.9-.7-2.4Z" transform="translate(1 1)"/><circle cx="11.6" cy="12.5" r="2.8"/>',
  arrow: '<path d="m12 5-7 7 7 7M5 12h14"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18m-13 5h2m4 0h2"/>',
  plane: '<path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/>',
  train: '<rect x="5" y="3" width="14" height="15" rx="4"/><path d="M5 10h14m-9 4h.01m4 0h.01m-6 4-2 3m10-3 2 3"/>',
  bed: '<path d="M3 18v-7m18 7v-4a3 3 0 0 0-3-3H9v5m-6 0h18m-18 2v3m18-3v3"/><path d="M3 11V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h13v17H6a2 2 0 0 1 0-4h13M8 7h7m-7 4h5"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
  wallet: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 8h15m2 3h-5a2 2 0 0 0 0 4h5m-5-2h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  clip: '<path d="m21 11-8.8 8.8a5 5 0 0 1-7.1-7.1l9.1-9.1a3.5 3.5 0 0 1 5 5l-9.3 9.3a2 2 0 0 1-2.8-2.8l8.4-8.4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  coffee: '<path d="M4 8h12v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Zm12 1h2a2 2 0 0 1 0 4h-2M3 21h16M8 3v2m4-2v2"/>',
  bag: '<path d="M5 8h14l2 13H3L5 8Zm4 1V6a3 3 0 1 1 6 0v3"/>',
  file: '<path d="M5 21V3h9l5 5v13H5Zm9-18v6h5M8 13h8m-8 4h5"/>',
  heart: '<path d="M20.8 5a5 5 0 0 0-7.1 0L12 6.7 10.3 5a5 5 0 0 0-7.1 7.1L12 21l8.8-8.9a5 5 0 0 0 0-7.1Z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  upload: '<path d="M12 15V3m-5 5 5-5 5 5M4 17v4h16v-4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 6-5 4 3 4-5 4 5"/>',
  share: '<path d="M12 16V3m-4 4 4-4 4 4M7 10H4v11h16V10h-3"/>',
  cloud: '<path d="M7 18h11a4 4 0 0 0 .4-8A6.5 6.5 0 0 0 6 9a4.5 4.5 0 0 0 1 9Z"/>',
  cloudCheck: '<path d="M7 18h11a4 4 0 0 0 .4-8A6.5 6.5 0 0 0 6 9a4.5 4.5 0 0 0 1 9Z"/><path d="m9 13 2 2 4-4"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2 6M20 6v5h-5"/>',
  warning: '<path d="m12 4 9 15H3L12 4Zm0 5v4m0 3h.01"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1L21 7l-4-4L5 15l-1 5Z"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  link: '<path d="m10 14 4-4m-6 6-2 2a3.5 3.5 0 1 1-5-5l4-4a3.5 3.5 0 0 1 5 0m4 6a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-2 2" transform="translate(1 -1) scale(.93)"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h2m-2 6h2m-2 6h2"/>'
};

export function icon(name, size = 21) {
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  svg.innerHTML = Object.hasOwn(icons, name) ? icons[name] : icons.folder;
  return svg;
}

export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['value', 'checked', 'selected', 'disabled', 'hidden', 'open'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) node.append(child.nodeType ? child : String(child));
  }
  return node;
}
export const action = (label, fn, options = {}) => el('button', { type: 'button', class: 'button ' + (options.class ?? 'secondary'),
  onClick: fn, disabled: options.disabled, 'aria-label': options.ariaLabel, title: options.title, ...options.attrs },
options.icon ? icon(options.icon, options.iconSize) : null, label);
export const nav = (label, to, options = {}) => el('a', { href: '#' + to, class: options.class ?? 'button secondary', 'aria-label': options.ariaLabel,
  'aria-current': options.current ? 'page' : null, 'data-nav': '', 'data-tab': options.tab, ...options.attrs }, options.icon ? icon(options.icon, options.iconSize) : null, label);
export const iconAction = (name, label, fn) => action(null, fn, { class: 'icon-button', icon: name, ariaLabel: label, title: label });
export const iconNav = (name, label, to) => nav(null, to, { class: 'button icon-button', icon: name, ariaLabel: label, attrs: { title: label } });
export const title = (heading, meta, right) => el('div', { class: 'page-heading' }, el('div', {},
  meta && el('p', { class: 'eyebrow' }, meta), el('h1', {}, heading)), right);
export const sectionTitle = (heading, right) => el('div', { class: 'section-heading' }, el('h2', {}, heading), right);
export const muted = text => el('p', { class: 'muted' }, text);
export const empty = (heading, text, controls, symbol) => el('div', { class: 'empty panel' },
  symbol && el('span', { class: 'section-icon petrolio' }, icon(symbol)), heading && el('h3', {}, heading), text && muted(text),
  controls && el('div', { class: 'actions' }, controls));
export const input = (name, value = '', options = {}) => el('input', { type: 'text', ...options, name, value: value ?? '' });
export const area = (name, value = '', options = {}) => el('textarea', { rows: 4, name, ...options }, value ?? '');
export function select(name, value, options, attrs = {}) {
  return el('select', { name, ...attrs }, options.map(([key, label]) => el('option', { value: key, selected: key === value }, label)));
}
let fieldSequence = 0;
export function field(label, control, hint) {
  const id = 'field-label-' + (++fieldSequence);
  control.setAttribute('aria-labelledby', id);
  if (hint) {
    const describedBy = [control.getAttribute('aria-describedby'), id + '-hint'].filter(Boolean).join(' ');
    control.setAttribute('aria-describedby', describedBy);
  }
  return el('label', { class: 'field' }, el('span', { id }, label), control, hint && el('small', { id: id + '-hint' }, hint));
}
export const check = (label, name, checked, onChange) => el('label', { class: 'check-label' }, input(name, 'yes', { type: 'checkbox', checked, onChange }), label);
export const group = (...content) => el('div', { class: 'field-grid' }, content);
export const submit = (text, attrs = {}) => el('button', { type: 'submit', class: 'button primary', ...attrs }, text);
export const line = (heading, sub, to, options = {}) => el('div', { class: 'row' },
  options.before,
  el(to ? 'a' : 'div', { href: to ? '#' + to : null, 'data-nav': to ? '' : null, class: 'row-main' },
    options.icon && el('span', { class: 'row-icon ' + (options.color ?? '') }, icon(options.icon, 19)),
    el('span', { class: 'row-copy' }, el('strong', {}, heading), sub && el('small', {}, sub)), options.amount && el('span', { class: 'row-amount' }, options.amount)),
  options.after ?? (to && icon('right', 16)));
export const list = (rows = []) => el('div', { class: 'list' }, rows);
export const toolbar = (...items) => el('div', { class: 'actions' }, items);
export const join = (...values) => values.filter(value => value != null && value !== '').join(' · ');
export const humanSize = size => size < 1000 ? size + ' B' : size < 1_000_000 ? Math.round(size / 1000) + ' KB' :
  new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(size / 1_000_000) + ' MB';
export const countLabel = (count, singular, plural) => count + ' ' + (count === 1 ? singular : plural);
export function when(value) {
  return new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
export function menu(label, entries) {
  const trigger = el('summary', { class: 'button icon-button', role: 'button', 'aria-expanded': 'false', 'aria-label': label, title: label }, icon('more'));
  const items = el('div', { class: 'menu-items' }, entries);
  const container = el('details', { class: 'menu' }, trigger, items);
  container.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(container.open));
    if (!container.open) return;
    const rect = trigger.getBoundingClientRect();
    const tabs = document.querySelector('.tabs');
    const bottom = tabs ? tabs.getBoundingClientRect().top : window.innerHeight;
    const below = bottom - rect.bottom - 10;
    const above = rect.top - 10;
    const up = below < items.scrollHeight && above > below;
    container.classList.toggle('menu-up', up);
    items.style.maxHeight = Math.max(100, Math.min(360, up ? above : below)) + 'px';
  });
  container.addEventListener('click', event => {
    if (event.target.closest('.menu-items button,.menu-items a')) container.open = false;
  });
  return container;
}
export const menuButton = (label, fn, danger = false) => action(label, fn, { class: 'menu-item' + (danger ? ' danger' : '') });
export const menuLink = (label, to) => nav(label, to, { class: 'button menu-item' });
export function chips(label, options, active, onChange) {
  return el('div', { class: 'chips', role: 'group', 'aria-label': label }, options.map(([key, labelText]) =>
    action(labelText, () => onChange(key), { class: 'chip', attrs: { 'aria-pressed': active === key ? 'true' : 'false' } })));
}

export function form(actionFn, ...content) {
  const error = el('p', { class: 'form-error', role: 'alert', hidden: true });
  const formEl = el('form', { class: 'form' }, content, error);
  formEl.addEventListener('submit', async event => {
    event.preventDefault();
    if (formEl.dataset.busy) return;
    const submitter = event.submitter ?? formEl.querySelector('[type=submit]');
    const data = new FormData(formEl);
    formEl.dataset.busy = 'true';
    formEl.inert = true;
    if (submitter) submitter.disabled = true;
    error.hidden = true;
    try { await actionFn(data, formEl); }
    catch (e) { error.textContent = e.message; error.hidden = false; }
    finally {
      delete formEl.dataset.busy;
      formEl.inert = false;
      if (submitter) submitter.disabled = false;
    }
  });
  return formEl;
}

export function dialog(heading, content) {
  const id = 'dialog-title-' + Math.random().toString(36).slice(2);
  const box = el('dialog', { class: 'dialog', 'aria-labelledby': id }, el('div', { class: 'dialog-inner' },
    el('div', { class: 'section-heading' }, el('h2', { id }, heading), iconAction('cross', 'Chiudi', () => box.close())), content));
  document.body.append(box);
  box.addEventListener('close', () => box.remove(), { once: true });
  box.showModal();
  return box;
}

export function confirmAction(heading, message, label, destructive = true) {
  return new Promise(resolve => {
    const box = dialog(heading, [el('p', {}, message), toolbar(
      action('Annulla', () => box.close(), { attrs: { autofocus: true } }),
      action(label, () => box.close('yes'), { class: destructive ? 'danger-button' : 'primary' })
    )]);
    box.addEventListener('close', () => resolve(box.returnValue === 'yes'), { once: true });
  });
}
