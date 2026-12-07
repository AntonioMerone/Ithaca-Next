import { emptyRecords, newId, requireValue, validateRecord } from '../model.js';
import { config } from './config.js';
import { validDriveId } from './drive-client.js';

export const sharedStores = ['trips', 'categories', 'items', 'notes', 'days', 'files', 'covers'];
export const assetStores = ['files', 'covers'];
export const rowKey = (store, id) => store + '/' + id;
const stableId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const incidental = new Set(['revision', 'updatedAt']);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function equal(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

export const makeOperation = (device, tripId, events) => ({
  version: config.protocol, id: newId(), device, tripId, at: new Date().toISOString(), events
});

export function validateOperation(op, { remote = false } = {}) {
  requireValue(op?.version === config.protocol && [op.id, op.device, op.tripId].every(stableId) &&
    typeof op.at === 'string' && Number.isFinite(Date.parse(op.at)) &&
    Array.isArray(op.events) && op.events.length > 0 && op.events.length <= 20_000, 'Operazione di sincronizzazione non valida.');
  const keys = new Set();
  for (const event of op.events) {
    requireValue(event && sharedStores.includes(event.store) && stableId(event.id) &&
      Array.isArray(event.parents) && event.parents.length <= 1024 && event.parents.every(id => stableId(id) && id !== op.id) &&
      new Set(event.parents).size === event.parents.length && (event.before || event.after), 'Riferimento in un’operazione non valido.');
    const key = rowKey(event.store, event.id);
    requireValue(!keys.has(key), 'Record ripetuto nella stessa operazione.');
    keys.add(key);
    for (const row of [event.before, event.after]) {
      if (row === null) continue;
      validateRecord(event.store, row);
      requireValue(row.id === event.id && (event.store === 'trips' ? row.id : row.tripId) === op.tripId, 'Viaggio o record non corrispondente.');
    }
    if (event.resolve !== undefined) requireValue(Array.isArray(event.resolve) && event.resolve.length <= 80 &&
      event.resolve.every(field => field === '$record' || field === '$asset' && assetStores.includes(event.store) && event.asset || !incidental.has(field) &&
        (Object.hasOwn(event.before ?? {}, field) || Object.hasOwn(event.after ?? {}, field))), 'Risoluzione non valida.');
    if (assetStores.includes(event.store) && event.after && (remote || event.asset)) {
      requireValue(validDriveId(event.asset?.remoteId) && digest(event.asset.sha) &&
        event.asset.size === event.after.size && event.asset.mime === event.after.mime &&
        (!event.after.sha256 || event.after.sha256 === event.asset.sha),
      'Allegato remoto privo di riferimento o impronta valida.');
    }
  }
  return op;
}

function operationOrder(operations) {
  const byId = new Map(operations.map(op => [op.id, op]));
  const pending = new Map();
  const dependants = new Map();
  const ready = [];
  for (const op of operations) {
    const parents = new Set(op.events.flatMap(event => event.parents));
    pending.set(op.id, parents.size);
    for (const parent of parents) {
      if (!byId.has(parent)) continue;
      if (!dependants.has(parent)) dependants.set(parent, []);
      dependants.get(parent).push(op);
    }
    if (!parents.size) ready.push(op);
  }
  for (let cursor = 0; cursor < ready.length; cursor++) {
    for (const next of dependants.get(ready[cursor].id) ?? []) {
      const count = pending.get(next.id) - 1;
      pending.set(next.id, count);
      if (!count) ready.push(next);
    }
  }
  return ready;
}

function projectRecord(events) {
  const byId = new Map(events.map(event => [event.op, event]));
  const children = new Set(events.flatMap(event => event.parents));
  const heads = events.filter(event => !children.has(event.op)).sort((a, b) => compare(a.op, b.op));
  const live = heads.filter(event => event.after);
  const conflict = [];
  const ancestry = new Map();
  function precedes(parent, child) {
    const pair = parent + ':' + child;
    if (ancestry.has(pair)) return ancestry.get(pair);
    const seen = new Set();
    const stack = [...(byId.get(child)?.parents ?? [])];
    let found = false;
    while (stack.length) {
      const current = stack.pop();
      if (current === parent) { found = true; break; }
      if (seen.has(current)) continue;
      seen.add(current);
      stack.push(...(byId.get(current)?.parents ?? []));
    }
    ancestry.set(pair, found);
    return found;
  }
  const newest = live.at(-1);
  const original = heads.map(event => event.after || event.before).filter(Boolean).at(-1);
  if (!newest) return { row: null, original, heads: heads.map(event => event.op), conflict };
  if (live.length !== heads.length) conflict.push({ field: '$record', variants: heads.map(event => ({ op: event.op, value: event.after })) });
  const fields = new Map();
  for (const event of events) {
    if (!event.after) continue;
    const forced = event.resolve ?? [];
    for (const field of new Set([...Object.keys(event.before ?? {}), ...Object.keys(event.after)])) {
      if (incidental.has(field) || field === 'sha256' && event.store === 'files' ||
        equal(event.before?.[field], event.after[field]) && !forced.includes(field) && !forced.includes('$record')) continue;
      const candidates = fields.get(field) ?? [];
      fields.set(field, [...candidates.filter(candidate => !precedes(candidate.op, event.op)), { op: event.op, value: event.after[field] }]);
    }
  }
  const row = { ...newest.after };
  for (const [field, candidates] of fields) {
    candidates.sort((a, b) => compare(a.op, b.op));
    const winner = candidates.at(-1);
    if (winner.value === undefined) delete row[field];
    else Object.defineProperty(row, field, { value: winner.value, enumerable: true, configurable: true, writable: true });
    if (candidates.some(candidate => !equal(candidate.value, winner.value))) conflict.push({ field, variants: candidates });
  }
  let valid = row;
  try { validateRecord(newest.store, row); }
  catch {
    valid = newest.after;
    conflict.length = 0;
    conflict.push({ field: '$record', variants: heads.map(event => ({ op: event.op, value: event.after })) });
  }
  let latestAssets = [];
  for (const event of events) {
    if (!event.asset || event.after?.size !== valid.size || event.after?.mime !== valid.mime || event.before && !event.resolve?.includes('$asset')) continue;
    latestAssets = [...latestAssets.filter(previous => !precedes(previous.op, event.op)), event];
  }
  latestAssets.sort((a, b) => compare(a.op, b.op));
  const versions = [...new Map(latestAssets.map(event => [event.asset.sha, { op: event.op, value: event.asset }])).values()];
  if (versions.length > 1) conflict.push({ field: '$asset', variants: versions });
  const asset = latestAssets.at(-1)?.asset;
  if (asset && newest.store === 'files' && valid.sha256) valid = { ...valid, sha256: asset.sha };
  return { row: valid, original, heads: heads.map(event => event.op), conflict, asset };
}

export function projectTrip(operations) {
  const sorted = operationOrder(operations);
  const events = new Map();
  for (const op of sorted) {
    for (const event of op.events) {
      const key = rowKey(event.store, event.id);
      if (!events.has(key)) events.set(key, []);
      // Dependencies on unrelated records cannot establish a revision for this record.
      requireValue(event.parents.every(parent => events.get(key).some(previous => previous.op === parent)),
        'Base di revisione non valida per ' + event.store + '.');
      events.get(key).push({ ...event, op: op.id });
    }
  }
  const states = new Map([...events].map(([key, rows]) => [key, projectRecord(rows)]));
  const data = emptyRecords();
  const conflicts = [];
  const assets = new Map();
  for (const [key, state] of states) {
    const store = key.split('/')[0];
    if (state.row) data[store].push({ ...state.row });
    for (const conflict of state.conflict) conflicts.push({ key, ...conflict });
    if (state.asset) assets.set(state.row.id, state.asset);
  }
  if (!data.trips.length && sharedStores.slice(1).some(store => data[store].length)) {
    const entry = [...states].find(([key]) => key.startsWith('trips/'));
    if (entry?.[1].original) {
      const [key, state] = entry;
      data.trips.push(state.original);
      conflicts.push({ key, field: '$record', variants: [{ value: state.original }, { value: null }] });
    }
  }
  if (data.trips.length) {
    const generals = data.categories.filter(row => row.isGeneral).sort((a, b) => compare(a.id, b.id));
    const general = generals[0] ?? [...states.values()].find(state => state.original?.isGeneral)?.original;
    if (general && !generals.length) data.categories.push(general);
    if (generals.length > 1) data.categories = data.categories.filter(row => !row.isGeneral || row.id === general.id);
    const categories = new Set(data.categories.map(row => row.id));
    const days = new Set(data.days.map(row => row.id));
    for (const row of data.items) {
      if (general && !categories.has(row.categoryId)) row.categoryId = general.id;
      if (row.legacyDayId && !days.has(row.legacyDayId)) row.legacyDayId = null;
    }
    const items = new Set(data.items.map(row => row.id));
    for (const row of data.files) if (row.itemId && !items.has(row.itemId)) row.itemId = null;
    if (data.covers.length > 1) {
      data.covers.sort((a, b) => compare(a.id, b.id));
      const keep = data.covers.at(-1);
      conflicts.push({ key: rowKey('covers', keep.id), field: '$cover', variants: data.covers.map(value => ({ value })) });
      data.covers = [keep];
    }
    const dates = new Map();
    data.days.sort((a, b) => compare(a.id, b.id));
    data.days = data.days.filter(row => {
      if (!row.date) return true;
      if (!dates.has(row.date)) { dates.set(row.date, row); return true; }
      const keep = dates.get(row.date);
      conflicts.push({ key: rowKey('days', keep.id), field: '$day', variants: [{ value: keep }, { value: row }] });
      return false;
    });
  }
  return { data, states, assets, conflicts, waiting: operations.length - sorted.length };
}
