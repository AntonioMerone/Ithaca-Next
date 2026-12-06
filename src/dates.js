const dayMs = 86_400_000;
const parts = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const short = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function today(date = new Date()) {
  return [String(date.getFullYear()).padStart(4, '0'), date.getMonth() + 1, date.getDate()]
    .map(String).map(part => part.padStart(2, '0')).join('-');
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

export const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const addDays = (date, count) => new Date(+new Date(date) + count * dayMs).toISOString().slice(0, 10);
export const difference = (from, to) => (+new Date(to) - +new Date(from)) / dayMs;
export const fullDate = value => value ? parts.format(new Date(value)) : '';
export const shortDate = value => value ? short.format(new Date(value)) : '';
export const dayRange = (start, end) => start && end ? difference(start, end) + 1 : 0;
export const nights = (start, end) => start && end ? difference(start, end) : null;
export const inPeriod = (date, trip) => Boolean(date && trip.startDate && trip.endDate && trip.startDate <= date && date <= trip.endDate);
export const formatMoment = (date, time) => [shortDate(date), time].filter(Boolean).join(' · ');

export function tripTiming(trip, now = today()) {
  const { startDate, endDate } = trip;
  const duration = dayRange(startDate, endDate);
  if (endDate && endDate < now) return { group: 'past', duration, label: 'Viaggio concluso' };
  if (startDate && startDate > now) {
    const remaining = difference(now, startDate);
    return { group: 'future', duration, label: remaining === 1 ? '1 giorno alla partenza' : remaining + ' giorni alla partenza' };
  }
  if (inPeriod(now, trip)) {
    return { group: 'current', duration, label: 'Giorno ' + (difference(startDate, now) + 1) + ' di ' + duration, departure: startDate === now ? 'Parti oggi' : '' };
  }
  return { group: 'undated', duration, label: startDate === now ? 'Parti oggi' : '' };
}

export function timezoneValid(value) {
  if (typeof value !== 'string' || !value || /^[+-]/.test(value)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
  catch { return false; }
}

// Search for matching instants on each side of a transition. A repeated or skipped
// local time cannot identify a unique departure.
export function zonedInstant(date, time, zone) {
  if (!validDate(date) || !validTime(time) || !timezoneValid(zone)) return null;
  const wall = +new Date(date + 'T' + time + ':00Z');
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const wallAt = instant => {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    return +new Date(p.year.padStart(4, '0') + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':00Z');
  };
  const candidates = new Set();
  for (const sample of [wall - dayMs, wall, wall + dayMs]) {
    const instant = wall - (wallAt(sample) - sample);
    if (wallAt(instant) === wall) candidates.add(instant);
  }
  return candidates.size === 1 ? [...candidates][0] : null;
}

export function nextDeparture(rows, now = Date.now()) {
  const bounds = rows.map(row => {
    const { departDate, departTime, departZone } = row.leg;
    const exact = zonedInstant(departDate, departTime, departZone);
    if (exact !== null) return { earliest: exact, latest: exact, row };
    if (!departDate) return { earliest: -Infinity, latest: Infinity, row };
    const midnight = +new Date(departDate);
    return { earliest: midnight - 14 * 3_600_000, latest: midnight + dayMs + 12 * 3_600_000, row };
  }).filter(bound => bound.latest >= now).sort((a, b) => a.earliest - b.earliest);
  const first = bounds[0];
  return first && first.earliest >= now && (!bounds[1] || first.latest < bounds[1].earliest) ? first.row : null;
}
