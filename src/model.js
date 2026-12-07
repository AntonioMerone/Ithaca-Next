import { validDate, validTime, timezoneValid } from './dates.js';
import { validCurrency } from './money.js';

export const palette = {
  terracotta: ['Terracotta', '#B56B50'], blu_notte: ['Blu notte', '#293D61'], oliva: ['Oliva', '#667A58'],
  lavanda: ['Lavanda', '#776589'], terra: ['Terra', '#92744C'], petrolio: ['Petrolio', '#244B50']
};
export const tripPalette = {
  ...palette, oliva: ['Verde oliva', palette.oliva[1]], petrolio: ['Verde petrolio', palette.petrolio[1]],
  bordeaux: ['Bordeaux', '#925565'], ocra: ['Ocra', '#9C753D'],
  antracite: ['Antracite', '#596265'], azzurro: ['Azzurro', '#557A93']
};
export const profiles = { generic: 'Generica', transport: 'Trasporto', stay: 'Soggiorno' };
export const modes = { flight: 'Aereo', train: 'Treno', bus: 'Autobus', car: 'Auto', ferry: 'Traghetto', taxi: 'Taxi', other: 'Altro' };
export const roles = { outbound: 'Andata', intermediate: 'Intermedio', return: 'Ritorno' };
export const boards = { room: 'Solo pernottamento', breakfast: 'Colazione inclusa', half: 'Mezza pensione', full: 'Pensione completa', inclusive: 'All inclusive', other: 'Altro' };
export const categoryIcons = { folder: 'Cartella', pin: 'Luoghi', plane: 'Viaggi', bed: 'Alloggi', coffee: 'Ristoranti', compass: 'Attività', bag: 'Shopping', check: 'Liste', file: 'Documenti', book: 'Cultura', heart: 'Preferiti' };
export const recordStores = ['trips', 'categories', 'items', 'notes', 'days', 'files', 'covers', 'suggestions'];
export const emptyRecords = () => Object.fromEntries(recordStores.map(name => [name, []]));
export const nowISO = () => new Date().toISOString();
export const newId = () => globalThis.crypto.randomUUID?.() ?? [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
export const record = (data, timestamp = nowISO()) => ({ ...data, id: newId(), createdAt: timestamp, updatedAt: timestamp });
export const stamp = data => ({ ...data, updatedAt: nowISO(), revision: (data.revision ?? 0) + 1 });
export const clean = value => String(value ?? '').trim();
export const bySort = (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
export const optional = value => clean(value) || null;
export const safeLink = value => {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
};

export const generalCategory = tripId => record({ tripId, name: 'Generale', color: 'petrolio', icon: 'folder', intro: null, order: 0, isGeneral: true });
export const newItem = (tripId, categoryId, context = {}) => record({
  tripId, categoryId, title: '', type: 'generic', notes: null, place: null, link: null,
  startDate: null, startTime: null, endDate: null, endTime: null, itinerary: false,
  check: null, cost: null, legs: [], primary: false, stay: null, order: 0, ...context
});
export const newLeg = () => ({
  id: newId(), mode: '', role: '', from: '', to: '', departDate: '', departTime: '',
  arriveDate: '', arriveTime: '', departZone: '', arriveZone: '', carrier: '', number: '', reference: '', details: ''
});
export const newStay = () => ({ city: '', address: '', inDate: '', inTime: '', outDate: '', outTime: '', reference: '', board: '', boardDetails: '' });

const types = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/heic': ['heic'],
  'image/heif': ['heif']
};
const inspectedMimes = Object.keys(types);
export const limits = Object.freeze({ warning: 10_000_000, cover: 5_000_000, json: 30_000_000, entries: 10_000 });
export const binaryMime = 'application/octet-stream';
export const baseMime = type => type.split(';', 1)[0].trim();
export const validMime = type => typeof type === 'string' && /^[\x20-\x7e]+$/.test(type) &&
  /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(baseMime(type));
export const validSha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const previewMimeForName = name => {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  return inspectedMimes.find(type => types[type].includes(extension));
};
const decodeASCII = bytes => new TextDecoder('ascii').decode(bytes);

export async function inspectFile(blob, mime) {
  if (!blob.size || !inspectedMimes.includes(mime)) return false;
  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const text = decodeASCII(head);
  if (mime === 'application/pdf') return /^%PDF-\d\.\d/.test(text);
  if (mime === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => head[i] === n);
  if (mime === 'image/jpeg') return head[0] === 255 && head[1] === 216 && head[2] === 255;
  if (mime === 'image/webp') return text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP';
  return text.slice(4, 8) === 'ftyp' && /(?:heic|heix|heim|heis|hevc|hevx|hevm|hevs|mif1|msf1)/.test(text.slice(8));
}

export function requireValue(test, message) { if (!test) throw new Error(message); }
export function validateDates(start, end, startTime, endTime, compareTimes = true) {
  const missing = value => value == null || value === '';
  requireValue(missing(start) || validDate(start), 'La data iniziale non è valida.');
  requireValue(missing(end) || validDate(end), 'La data finale non è valida.');
  requireValue(missing(startTime) || validTime(startTime), 'L’orario iniziale non è valido.');
  requireValue(missing(endTime) || validTime(endTime), 'L’orario finale non è valido.');
  requireValue(!start || !end || end >= start, 'La data finale non può precedere la data iniziale.');
  requireValue(!compareTimes || !start || start !== end || !startTime || !endTime || endTime >= startTime,
    'L’orario finale non può precedere l’orario iniziale nello stesso giorno.');
}

const maybeText = value => value == null || typeof value === 'string';
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
const validStamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const textFields = (row, fields) => fields.every(key => maybeText(row[key]));
const ordered = row => Number.isSafeInteger(row.order) && row.order >= 0;
const titleValid = value => typeof value === 'string' && Boolean(value.trim());
const oneOf = (value, choices) => !value || Object.hasOwn(choices, value);

export function validateRecord(store, row) {
  requireValue(row && typeof row === 'object' && validId(row.id) && validStamp(row.createdAt) && validStamp(row.updatedAt)
    && (row.revision == null || Number.isSafeInteger(row.revision) && row.revision >= 0), 'Record non valido in ' + store + '.');
  if (!['trips', 'suggestions'].includes(store)) requireValue(validId(row.tripId), 'Riferimento al viaggio non valido.');
  if (['trips', 'categories', 'suggestions', 'files'].includes(store)) requireValue(titleValid(row.name), 'Il nome è obbligatorio.');
  if (['trips', 'categories', 'suggestions'].includes(store)) requireValue(Object.hasOwn(store === 'trips' ? tripPalette : palette, row.color), 'Colore non valido.');
  if (store === 'trips') validateDates(row.startDate, row.endDate);
  if (store === 'categories' || store === 'suggestions') {
    requireValue(Object.hasOwn(categoryIcons, row.icon) && maybeText(row.intro), 'Categoria non valida.');
    if (store === 'categories') requireValue(ordered(row) && typeof row.isGeneral === 'boolean' && (!row.isGeneral || row.name === 'Generale'), 'Categoria non valida.');
    if (store === 'suggestions') requireValue(typeof row.hidden === 'boolean' && titleValid(row.key), 'Suggerimento non valido.');
  }
  if (store === 'items') {
    requireValue(titleValid(row.title), 'Il titolo è obbligatorio.');
    requireValue(ordered(row) && validId(row.categoryId) && Object.hasOwn(profiles, row.type)
      && textFields(row, ['notes', 'place', 'linkLabel', 'legacyDayId']) && (!row.link || safeLink(row.link))
      && [true, false, null].includes(row.check) && typeof row.itinerary === 'boolean' && typeof row.primary === 'boolean', 'Informazione non valida.');
    validateDates(row.startDate, row.endDate, row.startTime, row.endTime);
    if (row.cost != null) {
      const { amount, paid, currency } = row.cost;
      requireValue(validCurrency(currency) && Number.isSafeInteger(amount) && amount >= 0 && (paid === null || Number.isSafeInteger(paid) && paid >= 0 && paid <= amount), 'Costo o pagamento non valido.');
    }
    requireValue(Array.isArray(row.legs) && (row.type === 'transport' || !row.legs.length)
      && new Set(row.legs.map(leg => leg?.id)).size === row.legs.length, 'Tratte non valide.');
    for (const leg of row.legs) {
      requireValue(leg && validId(leg.id) && oneOf(leg.mode, modes) && oneOf(leg.role, roles) &&
        textFields(leg, ['from', 'to', 'carrier', 'number', 'reference', 'details']), 'Tratta non valida.');
      // Local arrival can have an earlier calendar date across the date line.
      validateDates(leg.departDate, null, leg.departTime);
      validateDates(leg.arriveDate, null, leg.arriveTime);
      requireValue(!leg.departZone || timezoneValid(leg.departZone), 'Fuso di partenza non valido. Usa un nome come Europe/Rome.');
      requireValue(!leg.arriveZone || timezoneValid(leg.arriveZone), 'Fuso di arrivo non valido. Usa un nome come Asia/Tokyo.');
    }
    if (row.stay != null) {
      requireValue(row.type === 'stay' && textFields(row.stay, ['city', 'address', 'reference', 'boardDetails']) &&
        oneOf(row.stay.board, boards), 'Soggiorno non valido.');
      validateDates(row.stay.inDate, row.stay.outDate, row.stay.inTime, row.stay.outTime);
    }
  }
  if (store === 'notes') requireValue(titleValid(row.text), 'Il testo dell’appunto è obbligatorio.');
  if (store === 'days') requireValue((validDate(row.date) && row.relative == null ||
    !row.date && Number.isInteger(row.relative) && row.relative >= 0) && textFields(row, ['place', 'notes']), 'Giornata non valida.');
  if (store === 'files' || store === 'covers') {
    requireValue(Number.isSafeInteger(row.size) && row.size >= 0 && validMime(row.mime), 'Tipo o dimensione del file non validi.');
    if (store === 'files') requireValue((row.itemId === null || validId(row.itemId)) && textFields(row, ['originalName', 'label']) &&
      (row.sha256 === undefined || validSha256(row.sha256)), 'Collegamento o impronta del documento non validi.');
    else requireValue(row.size > 0 && row.size <= limits.cover && inspectedMimes.includes(row.mime) && row.mime.startsWith('image/'), 'La copertina deve essere un’immagine.');
  }
  return row;
}

export function validateGraph(records) {
  const maps = {};
  for (const store of recordStores) {
    requireValue(Array.isArray(records[store]), 'Archivio incompleto (' + store + ').');
    maps[store] = new Map();
    for (const row of records[store]) {
      validateRecord(store, row);
      requireValue(!maps[store].has(row.id), 'Identificativo duplicato in ' + store + '.');
      maps[store].set(row.id, row);
    }
  }
  const generals = new Set();
  const covers = new Set();
  const days = new Set();
  const keys = new Set();
  for (const s of records.suggestions) {
    requireValue(!keys.has(s.key), 'Suggerimento duplicato.');
    keys.add(s.key);
  }
  for (const store of recordStores.filter(name => !['trips', 'suggestions'].includes(name))) {
    for (const row of records[store]) {
      requireValue(maps.trips.has(row.tripId), 'Viaggio mancante in ' + store + '.');
      if (store === 'categories' && row.isGeneral) {
        requireValue(!generals.has(row.tripId), 'Categoria Generale duplicata.');
        generals.add(row.tripId);
      }
      if (store === 'items') {
        requireValue(maps.categories.get(row.categoryId)?.tripId === row.tripId, 'Categoria dell’informazione non valida.');
        requireValue(!row.legacyDayId || maps.days.get(row.legacyDayId)?.tripId === row.tripId &&
          maps.days.get(row.legacyDayId)?.relative != null, 'Giornata relativa non valida.');
      }
      if (store === 'files' && row.itemId) requireValue(maps.items.get(row.itemId)?.tripId === row.tripId, 'Informazione del documento mancante.');
      if (store === 'covers') {
        requireValue(!covers.has(row.tripId), 'Copertina duplicata.');
        covers.add(row.tripId);
      }
      if (store === 'days' && row.date) {
        const key = row.tripId + '/' + row.date;
        requireValue(!days.has(key), 'Metadati della giornata duplicati.');
        days.add(key);
      }
    }
  }
  requireValue(generals.size === maps.trips.size, 'Categoria Generale mancante.');
  return maps;
}
