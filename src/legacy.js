import { emptyRecords, record, generalCategory, newItem, newLeg, newStay, clean, optional, palette, boards, limits, requireValue, validateGraph, inspectFile } from './model.js';
import { validDate, validTime } from './dates.js';
import { createCost, validCurrency } from './money.js';
import { normalize } from './projections.js';

const originalColor = { lavender: 'lavanda', navy: 'blu_notte', olive: 'oliva', teal: 'petrolio', earth: 'terra' };
const oldRoles = { andata: 'outbound', interno: 'intermediate', scalo: 'intermediate', ritorno: 'return', outbound: 'outbound', intermediate: 'intermediate', return: 'return' };
const historicalNames = { expenses: 'Spese', flights: 'Voli', stays: 'Alloggi', activities: 'Attività', timelineItems: 'Itinerario', checklistItems: 'Cose da fare' };
const datePart = value => validDate(typeof value === 'string' ? value.slice(0, 10) : null) ? value.slice(0, 10) : null;
const timePart = value => {
  const time = typeof value === 'string' ? value.includes('T') ? value.slice(11, 16) : value.slice(0, 5) : null;
  return validTime(time) ? time : null;
};
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const numberOrder = (value, fallback) => Number.isSafeInteger(value) && value >= 0 ? value : fallback;
const nameOr = (value, fallback) => optional(value) || fallback;
const cap = (value, length = 300) => value.slice(0, length);

function rowFrom(data, old, fallback) {
  const row = record(data, stamp(old.createdAt) ?? fallback);
  row.updatedAt = stamp(old.updatedAt) ?? row.createdAt;
  return row;
}

function range(start, end, issue, label) {
  const from = datePart(start);
  let to = datePart(end);
  if ((start && !from) || (end && !to)) issue(label, 'Data originale conservata nei dati storici.');
  if (from && to && to < from) {
    issue(label, 'La data finale precedente a quella iniziale è consultabile nei dati storici.');
    to = null;
  }
  return [from, to];
}

function v1Paid(old, amount, issue, label) {
  const known = old.paymentStatus || old.status;
  if (known === 'paid') return amount;
  if (known === 'unpaid') return 0;
  if (known === 'partial' && old.paidAmount == null) issue(label, 'Acconto senza importo. Il pagamento risulta da indicare.');
  return old.paidAmount ?? '';
}

function importCost(old, version, currency, issue, label) {
  const cost = old.cost ?? old.amount;
  if (cost == null || cost === '') return null;
  const code = validCurrency(old.currency) ? old.currency : currency;
  let payment = version === 1 ? v1Paid(old, cost, issue, label) : old.paid ?? '';
  if (old.currency && !validCurrency(old.currency)) {
    issue(label, 'Valuta non riconosciuta. Il costo originale resta consultabile nei dati storici.');
    return null;
  }
  try { return createCost(cost, payment, code); }
  catch {
    try {
      const partial = createCost(cost, '', code);
      issue(label, 'Pagamento non convertibile. L’importo originale resta consultabile nei dati storici.');
      return partial;
    } catch {
      issue(label, 'Costo non convertibile. L’importo originale resta consultabile nei dati storici.');
      return null;
    }
  }
}

function oldLeg(data, values = {}, mode = '') {
  return {
    ...newLeg(), from: data.from ?? '', to: data.to ?? '',
    departDate: datePart(data.departureDate || data.date) ?? '', departTime: timePart(data.departureTime || data.time || data.departureDate) ?? '',
    arriveDate: datePart(data.arrivalDate || data.endDate) ?? '', arriveTime: timePart(data.arrivalTime || data.endTime || data.arrivalDate) ?? '',
    role: oldRoles[data.direction ?? data.type] ?? '', mode,
    carrier: clean(data.airline ?? values.airline), number: clean(data.flightNumber ?? values.flightNumber),
    reference: clean(data.bookingNumber ?? values.bookingNumber), details: [data.baggage ?? values.baggage, data.stopover ?? values.stopover]
      .filter(value => typeof value === 'string' && value).join('\n')
  };
}

async function inlinePhoto(value) {
  if (typeof value !== 'string') return null;
  const match = /^data:(image\/(?:jpeg|png|webp|heic|heif));base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
  if (!match || match[2].length > Math.ceil(limits.cover * 4 / 3) + 32) return null;
  try {
    const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
    const blob = new Blob([bytes], { type: match[1] });
    return blob.size <= limits.cover && await inspectFile(blob, blob.type) ? blob : null;
  } catch { return null; }
}

export async function readLegacy(file, progress = () => {}) {
  requireValue(file.size <= limits.json, 'Il backup JSON supera ' + limits.json / 1_000_000 + ' MB.');
  const envelope = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  const { version, data } = envelope ?? {};
  requireValue(envelope?.app === 'Ithaca' && [1, 3, 4].includes(version) && data && Array.isArray(data.trips) &&
    (version === 1 || data.schemaVersion === version && Array.isArray(data.groups) && Array.isArray(data.items) && Array.isArray(data.days)),
  'Formato storico non riconosciuto. Sono supportati i backup Ithaca JSON 1, 3 e 4.');
  const result = emptyRecords();
  const blobs = new Map();
  const issues = [];
  const report = { type: 'Ithaca precedente', version, issues, preserved: 0 };
  const fallback = stamp(envelope.exportedAt) ?? new Date().toISOString();
  const issue = (name, reason) => issues.push(name + ' — ' + reason);
  const trips = new Map();
  const categories = new Map();
  const days = new Map();
  const suggestions = new Map();
  const categoryDefinitions = new Map((data.categories ?? []).map(row => [String(row.id), row]));
  const mappedStores = new Set(version === 1 ? ['trips', 'notes', ...Object.keys(historicalNames)] :
    ['trips', 'groups', 'items', 'days', 'categories', 'journals', 'schemaVersion']);
  const unmapped = Object.fromEntries(Object.entries(data).filter(([key, value]) => !mappedStores.has(key) &&
    value != null && (typeof value !== 'object' || Object.keys(value).length)));
  const unknownEnvelope = Object.fromEntries(Object.entries(envelope).filter(([key]) => !['app', 'version', 'data', 'exportedAt'].includes(key)));
  const orphanData = [];

  function remember(kind, row) {
    issue(kind, 'Riferimento al viaggio mancante. Il record è conservato nei dati storici.');
    orphanData.push({ kind, row });
  }
  function lookup(kind, row) {
    const trip = trips.get(String(row.tripId));
    if (!trip) remember(kind, row);
    return trip;
  }
  for (const [index, raw] of data.trips.entries()) {
    requireValue(raw && typeof raw === 'object' && raw.id != null && !trips.has(String(raw.id)), 'Identificativo di viaggio storico mancante o duplicato.');
    const name = cap(nameOr(raw.name ?? raw.title, 'Viaggio importato'), 200);
    const [startDate, endDate] = range(raw.startDate, raw.endDate, issue, name);
    const rawColor = raw.cover?.color ?? raw.color;
    const key = originalColor[rawColor] ?? rawColor;
    const color = Object.hasOwn(palette, key) ? key : Object.keys(palette)[index % Object.keys(palette).length];
    const legacy = { ...raw };
    const trip = rowFrom({ name, startDate, endDate, color, legacy }, raw, fallback);
    const general = generalCategory(trip.id);
    const currency = validCurrency(raw.currency) ? raw.currency : 'EUR';
    if (raw.currency && !validCurrency(raw.currency)) issue(name, 'Valuta predefinita storica non riconosciuta.');
    if (raw.cover?.photo) {
      const photo = await inlinePhoto(raw.cover.photo);
      if (photo) {
        const cover = rowFrom({ tripId: trip.id, size: photo.size, mime: photo.type }, raw, fallback);
        result.covers.push(cover);
        blobs.set(cover.id, photo);
        legacy.cover = { ...legacy.cover, photo: 'Fotografia conservata come copertina' };
      } else issue(name, 'Copertina non decodificabile. Il valore originale resta nei dati storici.');
    }
    trips.set(String(raw.id), { trip, general, currency, names: new Map([['generale', general]]) });
    result.trips.push(trip);
    result.categories.push(general);
    if (optional(raw.notes)) result.notes.push(rowFrom({ tripId: trip.id, text: clean(raw.notes) }, raw, fallback));
    report.preserved++;
    progress('Lettura dei viaggi storici', 0.1 + (index + 1) / data.trips.length * 0.25);
  }
  function categoryFor(owner, name, raw = {}) {
    const key = normalize(name);
    if (owner.names.has(key)) return owner.names.get(key);
    const row = rowFrom({ tripId: owner.trip.id, name: cap(name, 120), color: 'petrolio', icon: 'folder',
      isGeneral: false, order: numberOrder(raw.order, owner.names.size), intro: optional(raw.notes), legacy: raw.id == null ? null : raw }, raw, fallback);
    owner.names.set(key, row);
    result.categories.push(row);
    return row;
  }
  for (const old of data.groups ?? []) {
    const owner = lookup('Categoria', old);
    if (!owner) continue;
    const definition = categoryDefinitions.get(String(old.categoryId));
    const name = nameOr(old.labelOverride || old.name || definition?.name, 'Generale');
    let category = categoryFor(owner, name, old);
    if (old.id != null) {
      if (category.legacy !== old) {
        category.legacy = { ...category.legacy, additionalGroups: [...(category.legacy?.additionalGroups ?? []), old] };
        issue(name, 'Più gruppi con lo stesso nome sono stati riuniti nel viaggio.');
      }
      categories.set(owner.trip.id + '/' + old.id, category);
    }
  }
  for (const definition of categoryDefinitions.values()) {
    const name = optional(definition.name);
    const key = normalize(name);
    if (!name || key === 'generale' || suggestions.has(key)) continue;
    const suggestion = rowFrom({ key, name, color: 'petrolio', icon: 'folder', hidden: false, legacy: definition }, definition, fallback);
    suggestions.set(key, suggestion);
    result.suggestions.push(suggestion);
  }

  for (const old of data.days ?? []) {
    const owner = lookup('Giornata', old);
    if (!owner) continue;
    const date = datePart(old.date);
    const relative = date ? null : numberOrder(old.index, 0);
    const row = rowFrom({ tripId: owner.trip.id, date, relative, place: optional(old.place), notes: optional(old.notes),
      legacyNumber: relative, legacy: old }, old, fallback);
    if (old.id != null) days.set(owner.trip.id + '/' + old.id, row);
    result.days.push(row);
  }

  for (const old of data.notes ?? []) {
    const owner = lookup('Appunto', old);
    if (!owner) continue;
    const text = [optional(old.title), optional(old.content ?? old.text)].filter(Boolean).join('\n\n');
    if (text) result.notes.push(rowFrom({ tripId: owner.trip.id, text, legacy: old }, old, fallback));
    else remember('Appunto senza testo', old);
  }
  for (const old of data.journals ?? []) {
    const owner = lookup('Appunto', old);
    if (!owner) continue;
    if (optional(old.text)) result.notes.push(rowFrom({ tripId: owner.trip.id, text: clean(old.text), legacy: old }, old, fallback));
    else remember('Appunto senza testo', old);
  }

  const oldItems = version === 1 ?
    Object.keys(historicalNames).flatMap(store => (data[store] ?? []).map(row => [store, row])) :
    data.items.map(row => ['items', row]);
  const originals = new Set();
  for (const [index, [store, old]] of oldItems.entries()) {
    const owner = lookup('Informazione', old);
    if (!owner) continue;
    const { trip, general, currency } = owner;
    const source = old.legacy?.source ?? store;
    const values = old.legacy?.values ?? {};
    const key = trip.id + '/' + (store === 'items' ? 'items' : store) + '/' + old.id;
    if (old.id != null && originals.has(key)) { remember('Informazione con identificativo duplicato', old); continue; }
    originals.add(key);
    const title = cap(nameOr(old.title ?? old.name ?? old.structureName, joinLegacyName(old, source)));
    const category = version === 1 ? categoryFor(owner, nameOr(old.category || old.section, historicalNames[store])) :
      categories.get(trip.id + '/' + old.groupId) ?? general;
    if (version !== 1 && old.groupId != null && category === general && !categories.has(trip.id + '/' + old.groupId)) {
      issue(title, 'Categoria mancante. L’informazione è in Generale.');
    }
    const transport = old.profile === 'transport' || source === 'flights' || version === 1 && ['flight', 'trasporto'].includes(old.type);
    const stay = old.profile === 'stay' || source === 'stays' || version === 1 && old.type === 'hotel';
    const type = transport ? 'transport' : stay ? 'stay' : 'generic';
    const day = days.get(trip.id + '/' + old.dayId);
    let [startDate, endDate] = range(old.date || old.dueDate || day?.date, old.endDate, issue, title);
    let startTime = timePart(old.time);
    let endTime = timePart(old.endTime);
    if (startDate && startDate === endDate && startTime && endTime && endTime < startTime) {
      issue(title, 'L’orario finale originale resta consultabile nei dati storici.');
      endTime = null;
    }
    let legs = [];
    let lodging = null;
    if (transport) {
      const rawTransport = old.transport ?? {};
      const mode = source === 'flights' || old.type === 'flight' ? 'flight' : '';
      const rawLegs = rawTransport.legs ?? [];
      legs = rawLegs.length ? rawLegs.map((leg, i) => oldLeg(leg, i === 0 ? values : {}, mode)) :
        [oldLeg({ ...values, ...old, ...rawTransport }, values, mode)];
      startDate = null; endDate = null; startTime = null; endTime = null;
    }
    if (stay) {
      const rawStay = old.stay ?? {};
      const [inDate, outDate] = range(old.checkInDate || datePart(old.checkIn) || startDate, old.checkOutDate || datePart(old.checkOut) || endDate, issue, title);
      const inTime = timePart(old.checkIn || old.time);
      let outTime = timePart(old.checkOut || old.endTime);
      if (inDate && inDate === outDate && inTime && outTime && outTime < inTime) outTime = null;
      lodging = { ...newStay(), city: clean(rawStay.location || old.destinationName || old.location), inDate: inDate ?? '', outDate: outDate ?? '',
        inTime: inTime ?? '', outTime: outTime ?? '', reference: clean(old.bookingNumber),
        board: Object.hasOwn(boards, rawStay.board) ? rawStay.board : '', boardDetails: clean(old.mealsNotes || rawStay.description) };
      startDate = null; endDate = null; startTime = null; endTime = null;
    }
    const sourceCheck = old.hasCheckbox ? Boolean(old.checked) : version === 1 && source === 'checklistItems' ? Boolean(old.completed ?? old.done) : null;
    const datedIntention = version === 1 ? ['activities', 'timelineItems', 'flights', 'stays'].includes(store) : old.itinerary === true;
    const row = rowFrom(newItem(trip.id, category.id, { type, title, notes: optional(old.notes ?? values.notes),
      place: optional(old.location || old.destinationName), check: sourceCheck, cost: importCost(old, version, currency, issue, title),
      startDate, endDate, startTime, endTime, itinerary: datedIntention, primary: type === 'transport' && (source === 'flights' || Boolean(old.pinned)),
      legs, stay: lodging, order: numberOrder(old.order, index), legacyDayId: day?.relative != null ? day.id : null, legacy: old }), old, fallback);
    result.items.push(row);
    report.preserved++;
    if (index % 20 === 0) progress('Conversione delle informazioni storiche', 0.35 + index / oldItems.length * 0.65);
  }
  if (Object.keys(unmapped).length || Object.keys(unknownEnvelope).length || orphanData.length) {
    let first = result.trips[0];
    if (!first) {
      first = record({ name: 'Archivio storico Ithaca', color: 'petrolio', startDate: null, endDate: null, legacy: {} });
      result.trips.push(first);
      result.categories.push(generalCategory(first.id));
    }
    first.legacy = { ...first.legacy, otherRecords: unmapped, backupMetadata: unknownEnvelope, unlinked: orphanData };
    if (Object.keys(unmapped).length) issue('Archivio', 'Sezioni conservate nei dati storici: ' + Object.keys(unmapped).join(', ') + '.');
  }
  progress('Verifica della migrazione', 1);
  validateGraph(result);
  return { records: result, blobs, report };
}

function joinLegacyName(old, kind) {
  return [old.from, old.to].filter(Boolean).join(' → ') || historicalNames[kind] || 'Informazione importata';
}
