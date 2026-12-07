import { tripPath, withQuery } from '../router.js';
import { today, tripTiming, fullDate, shortDate, nights, nextDeparture, formatMoment, difference } from '../dates.js';
import { tripPalette, clean, optional, validateDates, requireValue } from '../model.js';
import { logistics, legTitle, legLabel } from '../projections.js';
import { expenseTotals, formatMoney } from '../money.js';
import { defaultCurrency } from '../preferences.js';
import { compressCover } from '../files.js';
import { shareTrip } from './invites.js';
import { el, icon, action, nav, title, sectionTitle, muted, input, field, group, submit, line, list,
  toolbar, join, countLabel, menu, menuButton, menuLink, form, confirmAction } from '../ui.js';

export const sections = [
  ['notes', 'Note', 'book', 'terracotta'], ['itinerary', 'Itinerario', 'map', 'blu_notte'],
  ['expenses', 'Spese', 'wallet', 'oliva'], ['documents', 'Documenti', 'folder', 'terra']
];

export function datePair(trip) {
  if (trip.startDate && trip.endDate) {
    return trip.startDate === trip.endDate ? shortDate(trip.startDate) + ' ' + trip.startDate.slice(0, 4)
      : shortDate(trip.startDate) + (trip.startDate.slice(0, 4) !== trip.endDate.slice(0, 4) ? ' ' + trip.startDate.slice(0, 4) : '') +
        ' – ' + shortDate(trip.endDate) + ' ' + trip.endDate.slice(0, 4);
  }
  if (trip.startDate) return 'Partenza ' + shortDate(trip.startDate) + ' ' + trip.startDate.slice(0, 4);
  if (trip.endDate) return 'Ritorno ' + shortDate(trip.endDate) + ' ' + trip.endDate.slice(0, 4);
  return 'Date da definire';
}

function cover(ctx, trip) {
  const meta = ctx.snapshot.covers.find(row => row.tripId === trip.id);
  return meta ? ctx.coverImage(meta.id) : null;
}

function tripHero(ctx, trip, preview = false) {
  const photo = cover(ctx, trip);
  return el('div', { class: 'trip-hero ' + trip.color + (photo ? ' with-cover' : '') + (preview ? ' trip-color-preview' : '') }, photo,
    el('div', { class: 'trip-hero-content' }, el('p', { class: 'eyebrow' }, preview ? 'Anteprima della testata' : 'Riepilogo'),
      el(preview ? 'p' : 'h1', { class: preview ? 'trip-preview-name' : null }, trip.name)));
}

async function removeTrip(ctx, trip) {
  const items = ctx.snapshot.items.filter(row => row.tripId === trip.id).length;
  const docs = ctx.snapshot.files.filter(row => row.tripId === trip.id).length;
  const notes = ctx.snapshot.notes.filter(row => row.tripId === trip.id).length;
  const approved = await confirmAction('Eliminare il viaggio?', 'Verranno eliminati “' + trip.name + '”, ' +
    countLabel(items, 'informazione', 'informazioni') + ', ' + countLabel(docs, 'documento', 'documenti') + ' e ' +
    countLabel(notes, 'appunto', 'appunti') + '.' + ctx.sharedDeletion(trip.id), 'Elimina viaggio');
  if (!approved) return;
  await ctx.run(async () => {
    await ctx.repo.deleteTrip(trip.id);
    await ctx.refresh();
    if (ctx.route.tripId) ctx.go('/', { replace: true, reset: true });
    else ctx.redraw();
    ctx.toast('Viaggio eliminato.');
  });
}

export const tripMenu = (ctx, trip, report = false) => menu('Menu di ' + trip.name, [
  menuLink('Modifica viaggio', tripPath(trip.id, 'edit')),
  menuLink('Colore del viaggio', withQuery(tripPath(trip.id, 'edit'), { field: 'color' })),
  report && menuLink('Esporta backup', withQuery('/settings/backup', { trip: trip.id })),
  !ctx.sync.guest(trip.id) && menuButton('Elimina viaggio', () => removeTrip(ctx, trip), true)
]);

function colorPicker(ctx, trip, name) {
  const preview = tripHero(ctx, trip, true);
  let color = trip.color;
  const samples = Object.entries(tripPalette).map(([key, [label, hex]]) =>
    el('label', { class: 'trip-swatch' },
      input('color', key, { type: 'radio', checked: key === color, onChange: () => {
        preview.classList.replace(color, key);
        color = key;
      } }),
      el('span', { class: 'trip-swatch-dot', style: '--swatch:' + hex, 'aria-hidden': 'true' }),
      el('span', {}, label)));
  const controls = el('fieldset', { class: 'trip-colors' }, el('legend', {}, 'Colore del viaggio'),
    el('div', { class: 'trip-swatches' }, samples), preview);
  name.addEventListener('input', () => { preview.querySelector('.trip-preview-name').textContent = clean(name.value) || trip.name; });
  if (ctx.route.query.get('field') === 'color') requestAnimationFrame(() => {
    controls.querySelector('input:checked')?.focus({ preventScroll: true });
    controls.scrollIntoView({ block: 'nearest' });
  });
  return controls;
}

function tripCard(ctx, entry, label, lead = false) {
  const { trip, timing } = entry;
  const photo = cover(ctx, trip);
  const actions = tripMenu(ctx, trip);
  const link = nav([
      el('span', { class: 'trip-card-meta' }, label && el('span', { class: 'trip-kind' }, label),
        ctx.sync.guest(trip.id) ? el('span', { class: 'trip-kind' }, 'Viaggio condiviso') :
          ctx.sync.ownerInvite(trip.id) && el('span', { class: 'trip-kind' }, 'Condiviso')),
      el('span', { class: 'trip-card-copy' }, el('strong', {}, trip.name), el('span', { class: 'trip-date' }, icon('calendar', 17), datePair(trip)),
        el('span', { class: 'trip-timing' }, join(timing.group === 'past' ? '' : timing.departure || timing.label,
          timing.duration ? countLabel(timing.duration, 'giorno', 'giorni') + ' di viaggio' : ''))),
      el('span', { class: 'trip-arrow' }, icon('right', 19))
    ], tripPath(trip.id), { class: 'trip-card-link', attrs: { 'aria-label': 'Apri ' + trip.name } });
  let timer;
  let origin;
  let longPress = false;
  link.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    origin = [event.clientX, event.clientY];
    longPress = false;
    timer = setTimeout(() => { longPress = true; actions.open = true; }, 525);
  });
  link.addEventListener('pointermove', event => {
    if (origin && Math.hypot(event.clientX - origin[0], event.clientY - origin[1]) > 12) clearTimeout(timer);
  });
  for (const event of ['pointerup', 'pointercancel', 'pointerout']) link.addEventListener(event, () => { clearTimeout(timer); origin = null; });
  link.addEventListener('contextmenu', event => { if (origin || longPress) event.preventDefault(); });
  link.addEventListener('click', event => { if (longPress) { event.preventDefault(); event.stopPropagation(); longPress = false; } });
  ctx.cleanup(() => clearTimeout(timer));
  return el('article', { class: 'trip-card ' + trip.color + (lead ? ' trip-card-lead' : '') + (photo ? ' with-cover' : '') },
    photo, link, el('div', { class: 'trip-card-menu' }, actions));
}

export function home(ctx) {
  const groups = { current: [], future: [], undated: [], past: [] };
  for (const trip of ctx.snapshot.trips) {
    const timing = tripTiming(trip);
    groups[timing.group].push({ trip, timing });
  }
  groups.current.sort((a, b) => b.trip.startDate.localeCompare(a.trip.startDate));
  groups.future.sort((a, b) => a.trip.startDate.localeCompare(b.trip.startDate));
  groups.undated.sort((a, b) => b.trip.createdAt.localeCompare(a.trip.createdAt));
  groups.past.sort((a, b) => (b.trip.startDate ?? b.trip.endDate).localeCompare(a.trip.startDate ?? a.trip.endDate));
  const heading = title('I miei viaggi');
  if (!ctx.snapshot.trips.length) {
    return ['I miei viaggi', el('div', { class: 'home' }, heading,
      el('section', { class: 'welcome panel' },
        el('div', { class: 'welcome-art', 'aria-hidden': 'true' },
          el('span', { class: 'orbit orbit-one' }), el('span', { class: 'orbit orbit-two' }),
          el('span', { class: 'orbit orbit-three' }), el('span', { class: 'welcome-emblem' }, icon('compass', 64))),
        el('div', { class: 'welcome-copy' }, el('h2', {}, 'Il tuo prossimo viaggio'),
          muted('Riunisci itinerario, note, spese e documenti in un unico posto.'),
          ctx.sync.current.mode !== 'local' && !ctx.sync.current.binding && !ctx.sync.current.authorized &&
            toolbar(nav('Collega Google Drive', '/settings/drive', { class: 'button primary', icon: 'cloud' }),
              action('Continua in locale', () => ctx.run(async () => { await ctx.sync.setMode('local'); ctx.redraw(); }), { class: 'secondary' })),
          toolbar(nav('Nuovo viaggio', '/new-trip', { class: 'button primary', icon: 'plus' }),
            nav('Importa un backup', '/settings/backup', { class: 'button secondary', icon: 'upload' })))) )];
  }
  if (ctx.route.query.has('past')) {
    return ['Viaggi passati', el('div', { class: 'stack' }, title('Viaggi passati'), el('div', { class: 'trip-grid' },
      groups.past.map(entry => tripCard(ctx, entry))))];
  }
  const [current, ...otherCurrent] = groups.current;
  const [next, ...future] = groups.future;
  const cardGroup = (label, rows, cardLabel) => rows.length ? el('section', { class: 'stack small-gap' }, sectionTitle(label),
    el('div', { class: 'trip-grid' }, rows.map(entry => tripCard(ctx, entry, cardLabel)))) : null;
  return ['I miei viaggi', el('div', { class: 'home stack' }, heading,
    (current || next) && el('div', { class: 'featured-trips' },
      current && tripCard(ctx, current, 'Viaggio in corso', true),
      next && tripCard(ctx, next, 'Prossimo viaggio', !current)),
    cardGroup('Altri viaggi in corso', otherCurrent, 'Viaggio in corso'),
    cardGroup('Altri viaggi futuri', future),
    cardGroup('Viaggi con date da definire', groups.undated),
    groups.past.length ? el('section', { class: 'stack small-gap' }, sectionTitle('Viaggi passati',
      nav('Vedi tutti', '/?past=1', { class: 'button plain' })),
    el('div', { class: 'trip-grid' }, groups.past.slice(0, 3).map(entry => tripCard(ctx, entry)))) : null,
    toolbar(nav('Nuovo viaggio', '/new-trip', { class: 'button primary', icon: 'plus' })))];
}

export function tripEditor(ctx, trip) {
  const editing = Boolean(trip);
  const heading = editing ? 'Modifica viaggio' : 'Un nuovo viaggio';
  const name = input('name', trip?.name, { required: true, maxlength: 200, placeholder: 'Es. Giappone', autocomplete: 'off', 'data-focus': 'trip-name' });
  const start = input('startDate', trip?.startDate, { type: 'date', min: '0001-01-01', max: '9999-12-31' });
  const end = input('endDate', trip?.endDate, { type: 'date', min: '0001-01-01', max: '9999-12-31' });
  const save = submit(editing ? 'Salva modifiche' : 'Crea viaggio', { disabled: !clean(name.value) });
  const removeCover = input('removeCover', 'yes', { type: 'checkbox' });
  const coverInput = input('cover', '', { type: 'file', accept: 'image/*' });
  const existingCover = editing && cover(ctx, trip);
  name.addEventListener('input', () => { save.disabled = !clean(name.value); });
  const dateError = el('p', { class: 'form-error', id: 'trip-date-error', role: 'alert', hidden: true });
  end.setAttribute('aria-describedby', dateError.id);
  const datesChanged = () => {
    const error = start.value && end.value && end.value < start.value ? 'Il ritorno non può precedere la partenza.' : '';
    end.setCustomValidity(error);
    end.setAttribute('aria-invalid', String(Boolean(error)));
    dateError.textContent = error;
    dateError.hidden = !error;
  };
  start.addEventListener('input', datesChanged);
  end.addEventListener('input', datesChanged);
  const body = form(async data => {
    const values = { name: clean(data.get('name')), startDate: optional(data.get('startDate')), endDate: optional(data.get('endDate')) };
    requireValue(values.name, 'Inserisci il nome del viaggio.');
    validateDates(values.startDate, values.endDate);
    try {
      if (editing) {
        const photo = data.get('cover');
        const newCover = photo?.size ? await compressCover(photo) : data.has('removeCover') ? null : undefined;
        await ctx.repo.updateTrip({ ...trip, ...values, color: data.get('color') }, newCover, trip);
        await ctx.saved('Viaggio aggiornato.', tripPath(trip.id));
      } else {
        const newTrip = await ctx.repo.createTrip(values);
        ctx.clean();
        await ctx.refresh();
        ctx.go(tripPath(newTrip.id), { replace: true, label: 'I miei viaggi' });
        ctx.toast('Viaggio creato.');
      }
    } catch (error) { throw ctx.formError(error); }
  },
  field('Nome del viaggio', name),
  group(field('Partenza', start), field('Ritorno', end)), dateError,
  !editing && muted('Puoi aggiungere le date anche più avanti.'),
  editing && colorPicker(ctx, trip, name),
  editing && existingCover && el('div', { class: 'cover-thumb' }, existingCover),
  editing && field('Foto di copertina', coverInput),
  existingCover && el('label', { class: 'check-label' }, removeCover, 'Rimuovi copertina'),
  toolbar(save, editing && action('Annulla', () => {
    ctx.clean();
    ctx.back(tripPath(trip.id));
  })));
  ctx.watchForm(body);
  return [heading, el('div', { class: 'narrow stack' }, title(heading), el('div', { class: 'panel form-panel' }, body),
    trip?.legacy && el('details', { class: 'panel section-panel disclosure' }, el('summary', {}, 'Dati originali di Ithaca'),
      el('pre', { class: 'legacy-data' }, JSON.stringify(trip.legacy, null, 2))),
    editing && !ctx.sync.guest(trip.id) && action('Elimina viaggio', () => removeTrip(ctx, trip), { class: 'plain danger' }))];
}

export function infoUrl(tripId, itemId, edit = false) {
  return tripPath(tripId, 'info/' + itemId + (edit ? '/edit' : ''));
}
export const newInfo = (tripId, query) => withQuery(tripPath(tripId, 'info/new'), query ?? {});

export function attachmentsBadge(ctx, item, files = ctx.data.attachments(item.id)) {
  if (!files.length) return null;
  const path = files.length === 1 ? tripPath(item.tripId, 'documents/' + files[0].id) : tripPath(item.tripId, 'documents/item/' + item.id);
  return nav(String(files.length), path, { class: 'button attachment-badge', icon: 'clip', iconSize: 16,
    ariaLabel: countLabel(files.length, 'allegato', 'allegati') + ' di ' + item.title });
}

function expandable(key, rows, display, important) {
  if (rows.length <= 4) return list(rows.map(display));
  const keep = new Set([0, 1, rows.length - 1]);
  rows.forEach((row, i) => { if (important(row)) keep.add(i); });
  const shown = list(rows.filter((_, i) => keep.has(i)).map(display));
  const button = action('Mostra tutti (' + rows.length + ')', () => {
    const open = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!open));
    button.textContent = open ? 'Mostra tutti (' + rows.length + ')' : 'Mostra meno';
    shown.replaceChildren(...rows.filter((_, i) => !open || keep.has(i)).map(display));
  }, { class: 'plain', attrs: { 'aria-expanded': 'false', 'aria-controls': key } });
  shown.id = key;
  return [shown, button];
}

function expenseCard(ctx, path) {
  const totals = expenseTotals(ctx.data.items);
  const codes = totals.size ? [...totals.keys()].sort() : [defaultCurrency()];
  return nav([
    el('div', { class: 'summary-costs' }, codes.map(code => {
      const amounts = totals.get(code);
      return el('div', { class: 'summary-cost' },
        el('strong', {}, formatMoney(amounts?.total ?? 0n, code)),
        amounts?.paid > 0n && el('small', {}, 'Pagato ' + formatMoney(amounts.paid, code)));
    })),
    muted('Totale spese')
  ], path, { class: 'stat panel summary-expenses' });
}

export function summary(ctx, notes) {
  const trip = ctx.trip;
  const path = suffix => tripPath(trip.id, suffix);
  const timing = tripTiming(trip);
  const { transports, stays } = logistics(ctx.data.items);
  const next = timing.group === 'current' ? nextDeparture(transports) : null;
  const sleeping = item => Boolean(timing.group === 'current' && item.stay?.inDate && item.stay?.outDate && item.stay.inDate <= today() && today() < item.stay.outDate);
  const arrival = leg => {
    if (!leg.arriveDate && !leg.arriveTime) return '';
    const offset = leg.departDate && leg.arriveDate ? difference(leg.departDate, leg.arriveDate) : 0;
    return 'Arrivo ' + formatMoment(leg.arriveDate, leg.arriveTime) + (offset > 0 ? ' (+' + offset + ')' : '');
  };
  const transit = row => line(legTitle(row.leg, row.item.title),
    join(row === next ? 'Prossima partenza' : '', legLabel(row.leg), formatMoment(row.leg.departDate, row.leg.departTime), arrival(row.leg)),
    infoUrl(trip.id, row.item.id), { icon: row.leg.mode === 'train' ? 'train' : 'plane', after: attachmentsBadge(ctx, row.item) ?? icon('right', 16) });
  const lodging = item => {
    const stay = item.stay ?? {};
    const nn = nights(stay.inDate, stay.outDate);
    return line(item.title, join(sleeping(item) ? 'Soggiorno attuale' : '', stay.city || item.place,
      [shortDate(stay.inDate), shortDate(stay.outDate)].filter(Boolean).join(' – '), nn !== null ? countLabel(nn, 'notte', 'notti') : ''),
    infoUrl(trip.id, item.id), { icon: 'bed', after: attachmentsBadge(ctx, item) ?? icon('right', 16) });
  };
  const dateCard = (label, date) => el('span', { class: 'date-column' }, el('span', { class: 'eyebrow' }, label),
    el('strong', {}, date ? date.slice(-2).replace(/^0/, '') : 'Da definire'), date && el('span', {}, fullDate(date)));
  const offline = ctx.data.files.length && action('Rendi disponibile offline', () => ctx.run(async () => {
    const downloaded = await ctx.sync.downloadTrip(trip.id);
    ctx.toast(downloaded ? countLabel(downloaded, 'documento scaricato', 'documenti scaricati') + ' per l’uso offline.' :
      'Tutti i documenti del viaggio sono disponibili offline.');
  }), { icon: 'download' });
  if (offline) ctx.cleanup(ctx.sync.subscribe(status => {
    const job = status.offlineTrip;
    offline.disabled = Boolean(job);
    offline.lastChild.textContent = job?.id === trip.id ? 'Scaricamento' + (job.total ? ' ' + job.saved + '/' + job.total : '…') :
      'Rendi disponibile offline';
  }));
  return ['Riepilogo', el('div', { class: 'stack summary' },
    tripHero(ctx, trip),
    (ctx.sync.canShare(trip.id) || offline) && toolbar(
      ctx.sync.canShare(trip.id) && action('Condividi viaggio', () => shareTrip(ctx, trip), { icon: 'share' }), offline),
    ctx.sync.guest(trip.id) && muted(ctx.sync.current.guestErrors[trip.id] ??
      (ctx.sync.guest(trip.id).legacy ? 'Chiedi al proprietario il nuovo link Google Drive per sincronizzare il viaggio.' : 'Viaggio condiviso')),
    nav([dateCard('Partenza', trip.startDate), dateCard('Ritorno', trip.endDate),
      el('span', { class: 'date-edit' }, icon('edit', 18), trip.startDate && trip.endDate ? 'Modifica date' : 'Aggiungi date')], path('edit'),
    { class: 'panel date-panel' }),
    el('div', { class: 'summary-stats' },
      el('div', { class: 'stat panel' }, el('strong', {}, timing.departure || timing.label || 'Da definire'),
        timing.departure ? muted(timing.label) : !timing.label && muted('Giorni alla partenza')),
      el('div', { class: 'stat panel' }, el('strong', {}, timing.duration > 0 ? countLabel(timing.duration, 'giorno', 'giorni') : 'Da definire'),
        muted('Durata del viaggio')),
      expenseCard(ctx, path('expenses'))),
    notes,
    el('div', { class: 'logistics-grid' },
      el('section', { class: 'panel section-panel' }, sectionTitle('Voli e trasporti'),
        transports.length ? expandable('summary-transport', transports, transit, row => row === next) : muted('Aggiungi le tratte principali del viaggio.'),
        nav('Aggiungi trasporto', newInfo(trip.id, { type: 'transport', primary: '1' }), { class: 'button plain', icon: 'plus' })),
      el('section', { class: 'panel section-panel' }, sectionTitle('Dove dormi'),
        stays.length ? expandable('summary-stays', stays, lodging, sleeping) : muted('Aggiungi gli alloggi del viaggio.'),
        nav('Aggiungi soggiorno', newInfo(trip.id, { type: 'stay' }), { class: 'button plain', icon: 'plus' }))),
    el('nav', { class: 'section-grid', 'aria-label': 'Sezioni del viaggio' }, sections.map(([suffix, label, symbol, color]) =>
      nav([el('span', { class: 'section-icon ' + color }, icon(symbol, 25)), el('strong', {}, label), icon('right', 17)],
        path(suffix), { class: 'section-tile panel' }))))];
}
