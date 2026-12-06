import { addDays, inPeriod, nights, difference } from './dates.js';
import { bySort, modes, roles } from './model.js';

export const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it')
  .replace(/['’ʼ\-‐‑–]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const matches = (query, ...values) => {
  const haystack = normalize(values.filter(Boolean).join(' '));
  return normalize(query).split(' ').every(term => haystack.includes(term));
};

export function tripData(snapshot, tripId) {
  const categories = snapshot.categories.filter(row => row.tripId === tripId).sort(bySort);
  const items = snapshot.items.filter(row => row.tripId === tripId).sort(bySort);
  const notes = snapshot.notes.filter(row => row.tripId === tripId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const files = snapshot.files.filter(row => row.tripId === tripId);
  const days = snapshot.days.filter(row => row.tripId === tripId);
  return { categories, items, notes, files, days,
    general: categories.find(row => row.isGeneral),
    category: id => categories.find(row => row.id === id),
    item: id => items.find(row => row.id === id),
    attachments: id => files.filter(row => row.itemId === id)
  };
}

export function categorySuggestions(snapshot, tripId) {
  const registry = new Map(snapshot.suggestions.map(row => [row.key, row]));
  const suggestions = new Map();
  for (const row of snapshot.categories) {
    const key = normalize(row.name);
    if (row.isGeneral || row.tripId === tripId || suggestions.has(key)) continue;
    suggestions.set(key, { ...row, key, count: 0 });
  }
  for (const [key, row] of registry) suggestions.set(key, { ...row, count: 0 });
  const byCategory = new Map(snapshot.categories.map(row => [row.id, normalize(row.name)]));
  for (const item of snapshot.items) {
    const suggestion = suggestions.get(byCategory.get(item.categoryId));
    if (suggestion) suggestion.count++;
  }
  return [...suggestions.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));
}

export function logistics(items) {
  const transports = items.filter(item => item.type === 'transport' && item.primary)
    .flatMap(item => item.legs.length ? item.legs.map(leg => ({ item, leg })) : [{ item, leg: {} }])
    .sort((a, b) => (a.leg.departDate || '9999-99-99').localeCompare(b.leg.departDate || '9999-99-99') ||
      (a.leg.departTime || '').localeCompare(b.leg.departTime || ''));
  const stays = items.filter(item => item.type === 'stay')
    .sort((a, b) => (a.stay?.inDate || '9999-99-99').localeCompare(b.stay?.inDate || '9999-99-99'));
  return { transports, stays };
}

export const legTitle = (leg, fallback) => [leg.from, leg.to].filter(Boolean).join(' → ') || fallback;
export const legLabel = leg => [roles[leg.role], modes[leg.mode]].filter(Boolean).join(' · ');
export const hasDate = item => Boolean(item.startDate || item.endDate || item.legs.some(leg => leg.departDate || leg.arriveDate) || item.stay?.inDate || item.stay?.outDate);

function eventsFor(item) {
  const out = [];
  function push(kind, date, time, title, detail, key) {
    if (date) out.push({ item, kind, date, time, title, detail, key: item.id + '/' + key });
  }
  push('activity', item.startDate, item.startTime, item.title, item.place, 'start');
  if (item.endDate && (item.endDate !== item.startDate || item.endTime) && (item.endDate !== item.startDate || !item.startTime)) {
    push(item.startDate ? 'end' : 'activity', item.endDate, item.endTime, item.title, item.place, 'end');
  }
  for (const leg of item.legs) {
    push('departure', leg.departDate, leg.departTime, legTitle(leg, item.title), legLabel(leg), leg.id + '/depart');
    push('arrival', leg.arriveDate, leg.arriveTime, leg.to || item.title, legLabel(leg), leg.id + '/arrive');
  }
  if (item.stay) {
    push('checkin', item.stay.inDate, item.stay.inTime, item.title, item.stay.city, 'in');
    push('checkout', item.stay.outDate, item.stay.outTime, item.title, item.stay.city, 'out');
  }
  return out;
}

export function itinerary(trip, data) {
  const dated = new Map();
  const outside = [];
  const unplanned = [];
  const stays = [];
  for (const item of data.items) {
    const events = eventsFor(item);
    if (!events.length && item.itinerary && !item.legacyDayId) unplanned.push(item);
    for (const event of events) {
      if (!inPeriod(event.date, trip)) outside.push(event);
      else {
        if (!dated.has(event.date)) dated.set(event.date, []);
        dated.get(event.date).push(event);
      }
    }
    if (item.stay?.inDate && item.stay?.outDate) stays.push(item);
  }
  const sort = (a, b) => a.date.localeCompare(b.date) || (a.time || '99:99').localeCompare(b.time || '99:99') || bySort(a.item, b.item);
  const metadata = new Map(data.days.filter(day => day.date).map(day => [day.date, day]));
  return {
    outside: outside.sort(sort), unplanned,
    legacy: data.days.filter(day => !day.date).sort((a, b) => a.relative - b.relative),
    outsideMetadata: data.days.filter(day => day.date && !inPeriod(day.date, trip)).sort((a, b) => a.date.localeCompare(b.date)),
    day(date) {
      const events = [...(dated.get(date) ?? [])].sort(sort);
      const sleep = stays.filter(item => item.stay.inDate <= date && date < item.stay.outDate)
        .map(item => ({ item, number: difference(item.stay.inDate, date) + 1, total: nights(item.stay.inDate, item.stay.outDate) }));
      return { meta: metadata.get(date), events, sleep };
    }
  };
}

export function searchTrip(query, data) {
  if (!normalize(query)) return [];
  const results = [];
  for (const item of data.items) {
    const category = data.category(item.categoryId)?.name;
    const strong = matches(query, item.title);
    if (strong || matches(query, item.title, item.notes, item.place, category, item.stay?.city, item.stay?.address,
      ...item.legs.flatMap(leg => [leg.from, leg.to]))) results.push({ type: 'item', row: item, title: item.title, context: category, rank: strong ? 0 : 4 });
    for (const event of eventsFor(item)) {
      if (event.kind !== 'activity' && matches(query, event.title, item.title, event.detail)) {
        results.push({ type: 'event', row: event, title: event.title, rank: 5 });
      }
    }
  }
  for (const row of data.categories) if (matches(query, row.name, row.intro)) results.push({ type: 'category', row, title: row.name, rank: 1 });
  for (const row of data.files) if (matches(query, row.name)) results.push({ type: 'file', row, title: row.name, context: data.item(row.itemId)?.title, rank: 2 });
  for (const row of data.notes) if (matches(query, row.text)) results.push({ type: 'note', row, title: row.text, rank: 6 });
  for (const row of data.days) if (matches(query, row.place, row.notes)) results.push({ type: 'day', row, title: row.place || (row.date ?? 'Giornata importata'), rank: 5 });
  return results.sort((a, b) => a.rank - b.rank);
}
