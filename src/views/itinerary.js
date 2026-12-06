import { tripPath, withQuery } from '../router.js';
import { today, inPeriod, dayRange, addDays, difference, fullDate, shortDate, validDate } from '../dates.js';
import { record, optional, requireValue } from '../model.js';
import { itinerary, matches } from '../projections.js';
import { infoUrl, newInfo } from './trips.js';
import { el, icon, action, nav, title, sectionTitle, muted, empty, input, area, field, submit, line, list,
  toolbar, join, countLabel, form, dialog } from '../ui.js';

export const eventLabels = { activity: 'Attività', end: 'Fine attività', departure: 'Partenza', arrival: 'Arrivo', checkin: 'Check-in', checkout: 'Check-out' };
const eventIcons = { activity: 'pin', end: 'clock', departure: 'plane', arrival: 'plane', checkin: 'bed', checkout: 'bed' };
const local = (ctx, suffix = '') => tripPath(ctx.trip.id, 'itinerary' + (suffix ? '/' + suffix : ''));
export const dayUrl = (tripId, date) => withQuery(tripPath(tripId, 'itinerary'), { date });

function dayEditor(ctx, date, old) {
  const box = dialog(fullDate(date), form(async data => {
    try {
      await ctx.repo.saveDay({ ...(old ?? record({ tripId: ctx.trip.id, date, relative: null })),
        place: optional(data.get('place')), notes: optional(data.get('notes')) }, !old);
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Giornata aggiornata.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Località', input('place', old?.place, { autofocus: true })), field('Appunti della giornata', area('notes', old?.notes)), submit('Salva giornata')));
}

function movingItem(item, date) {
  const endDate = item.startDate && item.endDate ? addDays(date, difference(item.startDate, item.endDate)) : null;
  return { ...item, startDate: date, startTime: item.startTime || (!item.startDate ? item.endTime : null),
    endDate, endTime: endDate ? item.endTime : null, itinerary: true, legacyDayId: null };
}

function pickDay(ctx, item, proposed) {
  const trip = ctx.trip;
  const box = dialog('Programma attività', form(async data => {
    try {
      const date = data.get('date');
      requireValue(inPeriod(date, trip), 'Scegli una giornata compresa nelle date del viaggio.');
      await ctx.repo.saveItem(movingItem(item, date));
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Attività programmata.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Giorno', input('date', inPeriod(proposed, trip) ? proposed : trip.startDate, {
    type: 'date', min: trip.startDate, max: trip.endDate, required: true, autofocus: true })), submit('Assegna alla giornata')));
}

function pickItem(ctx, date) {
  const options = ctx.data.items.filter(item => item.type === 'generic' && item.startDate !== date);
  const search = input('item-search', '', { type: 'search', placeholder: 'Cerca un’informazione', 'aria-label': 'Cerca un’informazione', autofocus: true });
  const choices = el('div', { class: 'stack small-gap' });
  function populate() {
    const visible = options.filter(item => matches(search.value, item.title, ctx.data.category(item.categoryId)?.name));
    choices.replaceChildren(...(visible.length ? visible.map(item => action(join(item.title, item.startDate ? shortDate(item.startDate) : null),
      () => ctx.run(async () => {
        await ctx.repo.saveItem(movingItem(item, date));
        box.close(); await ctx.refresh(); ctx.redraw(); ctx.toast('Attività programmata.');
      }), { class: 'secondary' })) : [muted('Nessuna informazione disponibile.')]));
  }
  search.addEventListener('input', populate);
  populate();
  const box = dialog('Seleziona dalle informazioni esistenti', [search, choices]);
}

function eventRow(ctx, event, date, outside = false) {
  const sub = join(event.kind === 'activity' ? '' : eventLabels[event.kind], outside ? fullDate(event.date) : '',
    event.time, event.detail, event.kind === 'activity' && event.item.endDate === event.date ? event.item.endTime && 'fino alle ' + event.item.endTime : '');
  const move = event.kind === 'activity' && event.item.type === 'generic' && Boolean(ctx.trip.startDate && ctx.trip.endDate);
  return line(event.title, sub, infoUrl(ctx.trip.id, event.item.id), { icon: eventIcons[event.kind],
    after: move ? action('Sposta', () => pickDay(ctx, event.item, date), { class: 'plain', ariaLabel: 'Sposta ' + event.title }) : null });
}

function pagination(ctx, date, total) {
  const trip = ctx.trip;
  const index = difference(trip.startDate, date);
  const first = Math.max(0, Math.min(index - 4, total - 9));
  const last = Math.min(total, first + 9);
  const selectDate = input('day', date, { type: 'date', min: trip.startDate, max: trip.endDate, 'aria-label': 'Vai a una giornata' });
  function show(next) { if (inPeriod(next, trip)) { ctx.query({ date: next }); ctx.redraw(); } }
  selectDate.addEventListener('change', () => show(selectDate.value));
  const days = el('div', { class: 'day-strip', 'aria-label': 'Giornate' },
    Array.from({ length: last - first }, (_, i) => {
      const dayIndex = first + i;
      const value = addDays(trip.startDate, dayIndex);
      return action([el('strong', {}, 'G ' + (dayIndex + 1)), el('span', {}, shortDate(value))], () => show(value),
        { class: 'day-chip', attrs: { 'aria-pressed': value === date ? 'true' : 'false', 'aria-current': value === today() ? 'date' : null,
          'data-active-day': value === date ? '' : null } });
    }));
  requestAnimationFrame(() => { const active = days.querySelector('[data-active-day]'); if (active) days.scrollLeft = active.offsetLeft - days.offsetLeft - 70; });
  return el('div', { class: 'stack small-gap' }, days,
    toolbar(action('Precedente', () => show(addDays(date, -1)), { disabled: index === 0 }),
      action('Successivo', () => show(addDays(date, 1)), { disabled: index === total - 1 }),
      inPeriod(today(), trip) && action('Oggi', () => show(today()), { class: 'plain' }), selectDate));
}

export function itineraryHome(ctx) {
  const trip = ctx.trip;
  const total = dayRange(trip.startDate, trip.endDate);
  if (!total) return planning(ctx, true);
  const query = ctx.route.query.get('date');
  const date = inPeriod(query, trip) ? query : inPeriod(today(), trip) ? today() : trip.startDate;
  const projection = itinerary(trip, ctx.data);
  const { meta, events, sleep } = projection.day(date);
  const section = (label, rows) => rows.length ? el('section', { class: 'stack small-gap' }, sectionTitle(label),
    list(rows.map(event => eventRow(ctx, event, date)))) : null;
  const timed = events.filter(row => row.time);
  const untimed = events.filter(row => !row.time);
  return ['Itinerario', el('div', { class: 'stack' }, title('Itinerario', trip.name),
    toolbar(nav('Panoramica', local(ctx, 'overview'), { icon: 'list' }), nav('Da programmare', local(ctx, 'planning'), { icon: 'calendar' }),
      (projection.outside.length || projection.outsideMetadata.length) ? nav('Fuori periodo', withQuery(local(ctx, 'planning'), { view: 'outside' })) : null),
    pagination(ctx, date, total),
    el('section', { class: 'panel section-panel day-heading' }, sectionTitle('Giorno ' + (difference(trip.startDate, date) + 1),
      action('Modifica giornata', () => dayEditor(ctx, date, meta), { icon: 'edit', class: 'plain' })),
    el('p', { class: 'day-date' }, fullDate(date)), meta?.place && el('p', { class: 'with-icon' }, icon('pin', 18), meta.place),
    meta?.notes && el('p', { class: 'prose' }, meta.notes)),
    sleep.length ? el('section', { class: 'panel section-panel' }, sectionTitle('Dove dormi'),
      list(sleep.map(({ item, number, total: nn }) => line(item.title, 'Notte ' + number + ' di ' + nn, infoUrl(trip.id, item.id), { icon: 'bed' })))) : null,
    section('Con orario', timed), section('Senza orario', untimed),
    !events.length && empty('Giornata libera', 'Aggiungi un’attività oppure scegli un’informazione già presente.', null, 'calendar'),
    toolbar(nav('Aggiungi attività', newInfo(trip.id, { date }), { class: 'button primary', icon: 'plus' }),
      action('Seleziona dalle informazioni esistenti', () => pickItem(ctx, date))))];
}

export function overview(ctx) {
  const trip = ctx.trip;
  const total = dayRange(trip.startDate, trip.endDate);
  if (!total) return planning(ctx, true);
  const projection = itinerary(trip, ctx.data);
  const limit = 30;
  const count = Math.ceil(total / limit);
  const requested = Number(ctx.route.query.get('page')) || 1;
  const page = Math.max(1, Math.min(count, Math.trunc(requested)));
  const start = (page - 1) * limit;
  const go = value => { ctx.query({ page: value }); ctx.redraw(); window.scrollTo(0, 0); };
  const rows = Array.from({ length: Math.min(total - start, limit) }, (_, index) => {
    const i = start + index;
    const date = addDays(trip.startDate, i);
    const day = projection.day(date);
    const activities = day.events.filter(event => event.kind === 'activity').length;
    return line('Giorno ' + (i + 1) + ' · ' + fullDate(date), join(day.meta?.place, countLabel(activities, 'attività', 'attività')), dayUrl(trip.id, date), {
      after: [day.events.some(event => ['departure', 'arrival'].includes(event.kind)) && el('span', { class: 'row-icon blu_notte', role: 'img', 'aria-label': 'Trasporto' }, icon('plane', 16)),
        (day.sleep.length || day.events.some(event => ['checkin', 'checkout'].includes(event.kind))) ? el('span', { class: 'row-icon terra', role: 'img', 'aria-label': 'Soggiorno' }, icon('bed', 16)) : null, icon('right', 16)]
    });
  });
  return ['Panoramica', el('div', { class: 'stack' }, title('Panoramica', join(trip.name, countLabel(total, 'giorno', 'giorni'))),
    list(rows), count > 1 && toolbar(action('Precedente', () => go(page - 1), { disabled: page <= 1 }),
      el('span', {}, 'Pagina ' + page + ' di ' + count), action('Successiva', () => go(page + 1), { disabled: page >= count })))];
}

export function planning(ctx, main = false) {
  const trip = ctx.trip;
  const projection = itinerary(trip, ctx.data);
  const dates = Boolean(trip.startDate && trip.endDate);
  const view = ctx.route.query.get('view') ?? 'queue';
  const toggle = value => { ctx.query({ view: value }); ctx.redraw(); };
  const heading = main ? 'Itinerario' : view === 'outside' ? 'Fuori periodo' : 'Da programmare';
  const legacyView = el('section', { class: 'stack small-gap' }, sectionTitle('Giornate importate'),
    projection.legacy.map(day => el('details', { class: 'panel section-panel disclosure', id: 'legacy-' + day.id,
      open: ctx.route.query.get('legacy') === day.id }, el('summary', {}, join('Giorno ' + (day.legacyNumber ?? day.relative + 1), day.place)),
    day.notes && el('p', { class: 'prose' }, day.notes),
    list(ctx.data.items.filter(item => item.legacyDayId === day.id).map(item => line(item.title, item.startTime, infoUrl(trip.id, item.id),
      { after: dates && item.type === 'generic' ? action('Programma', () => pickDay(ctx, item), { class: 'plain' }) : null }))))));
  return [heading, el('div', { class: 'stack' }, title(heading, trip.name),
    !dates && toolbar(nav('Aggiungi le date del viaggio', tripPath(trip.id, 'edit'), { icon: 'calendar' })),
    toolbar(action('Da programmare', () => toggle('queue'), { class: view === 'queue' ? 'primary' : 'secondary' }),
      action('Fuori periodo', () => toggle('outside'), { class: view === 'outside' ? 'primary' : 'secondary' })),
    view === 'outside' ? [
      projection.outside.length ? list(projection.outside.map(event => eventRow(ctx, event, null, true))) : empty('Nessuna attività fuori periodo'),
      projection.outsideMetadata.length > 0 && el('section', { class: 'stack small-gap' }, sectionTitle('Giornate fuori periodo'),
        list(projection.outsideMetadata.map(row => line(fullDate(row.date), join(row.place, row.notes), null,
          { after: action('Modifica', () => dayEditor(ctx, row.date, row), { class: 'plain' }) }))))
    ] : [
      projection.unplanned.length ? list(projection.unplanned.map(item => line(item.title, ctx.data.category(item.categoryId)?.name, infoUrl(trip.id, item.id), {
        after: dates && item.type === 'generic' ? action('Programma', () => pickDay(ctx, item), { class: 'plain' }) : null
      }))) : empty('Nessuna attività da programmare', 'Qui compaiono le informazioni che scegli di aggiungere all’itinerario.'),
      toolbar(nav('Aggiungi attività', newInfo(trip.id, { plan: '1' }), { class: 'button primary', icon: 'plus' }))
    ], projection.legacy.length > 0 && legacyView)];
}
