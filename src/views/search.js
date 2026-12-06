import { tripPath, withQuery } from '../router.js';
import { searchTrip } from '../projections.js';
import { fullDate, inPeriod } from '../dates.js';
import { infoUrl } from './trips.js';
import { dayUrl, eventLabels } from './itinerary.js';
import { el, title, muted, empty, input, line, list, join, countLabel } from '../ui.js';

export function search(ctx) {
  const tripId = ctx.trip.id;
  const path = suffix => tripPath(tripId, suffix);
  const text = input('q', ctx.route.query.get('q') ?? '', { type: 'search', class: 'search-input', placeholder: 'Titoli, luoghi, appunti, documenti…',
    'aria-label': 'Cerca nel viaggio', 'data-focus': 'global-search' });
  const results = el('div', { class: 'stack small-gap' });
  const dayLink = date => inPeriod(date, ctx.trip) ? dayUrl(tripId, date) : withQuery(path('itinerary/planning'), { view: 'outside' });
  const render = result => {
    const { type, row, title: name, context } = result;
    if (type === 'item') return line(name, join('Informazione', context), infoUrl(tripId, row.id), { icon: 'book', color: 'terracotta' });
    if (type === 'file') return line(name, join('Documenti', context), path('documents/' + row.id), { icon: 'file', color: 'terra' });
    if (type === 'category') return line(name, 'Categoria delle Note', path('notes/category/' + row.id), { icon: row.icon, color: row.color });
    if (type === 'note') return line(name.slice(0, 130), 'Appunti veloci', withQuery(path('notes/quick'), { note: row.id }), { icon: 'edit', color: 'terracotta' });
    if (type === 'event') return line(name, join('Itinerario', eventLabels[row.kind], fullDate(row.date)), dayLink(row.date), { icon: 'calendar', color: 'blu_notte' });
    return line(name, join('Giornata', row.date ? fullDate(row.date) : 'Importata'), row.date ? dayLink(row.date)
      : withQuery(path('itinerary/planning'), { legacy: row.id }), { icon: 'map', color: 'blu_notte' });
  };
  function populate() {
    const query = text.value.trim();
    const rows = searchTrip(query, ctx.data);
    results.replaceChildren(...(!query ? [muted('Cerca nelle informazioni di ' + ctx.trip.name + '.')] : rows.length ? [
      el('p', { class: 'muted', role: 'status' }, countLabel(rows.length, 'risultato', 'risultati')), list(rows.map(render))
    ] : [empty('Nessun risultato', 'Prova con un altro termine.')]));
  }
  text.addEventListener('input', () => { ctx.query({ q: text.value }); populate(); });
  populate();
  return ['Cerca nel viaggio', el('div', { class: 'stack' }, title('Cerca nel viaggio', ctx.trip.name), text, results)];
}
