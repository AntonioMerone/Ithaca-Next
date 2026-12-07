import { tripPath, withQuery } from '../router.js';
import { clean, optional, profiles, roles, modes, boards, newLeg, newStay, newItem, record, safeLink, requireValue, limits, validateRecord } from '../model.js';
import { formatMoment, fullDate, nights, difference } from '../dates.js';
import { createCost, decimal, formatMoney, payment, currencies, commonCurrencies } from '../money.js';
import { defaultCurrency } from '../preferences.js';
import { prepareFiles } from '../files.js';
import { legTitle, legLabel } from '../projections.js';
import { infoUrl } from './trips.js';
import { removeItem } from './notes.js';
import { fileRow, uploadDialog, watchFileRows } from './documents.js';
import { el, icon, action, nav, title, sectionTitle, muted, input, area, select, field, check, group, submit, list,
  toolbar, join, countLabel, humanSize, menu, menuButton, menuLink, form, confirmAction, dialog } from '../ui.js';

const dateInput = (name, value) => input(name, value, { type: 'date', min: '0001-01-01', max: '9999-12-31' });
const timeInput = (name, value) => input(name, value, { type: 'time' });
const options = (values, placeholder) => [['', placeholder], ...Object.entries(values)];
const dateTime = (prefix, dateLabel, date, time) => group(field(dateLabel, dateInput(prefix + 'Date', date)), field('Ora ' + dateLabel.toLowerCase(), timeInput(prefix + 'Time', time)));
const detailFields = { dates: 'Data e ora', cost: 'Costo', check: 'Checkbox', notes: 'Note', place: 'Luogo', link: 'Link', files: 'Allegati' };

export function costFields(cost) {
  const currency = cost?.currency ?? defaultCurrency();
  const format = (key, amount) => input(key, decimal(amount, currency), { inputmode: 'decimal', placeholder: '0,00' });
  const amount = format('amount', cost?.amount);
  const paid = format('paid', cost?.paid);
  const codes = [...new Set([...commonCurrencies, ...currencies])];
  const code = select('currency', currency, codes.map(value => [value, value]));
  const status = el('p', { class: 'muted payment-preview', role: 'status' });
  const preview = () => {
    try {
      const current = createCost(amount.value, paid.value, code.value);
      if (!current) { status.textContent = ''; return; }
      const state = payment(current);
      status.textContent = join(state.label, state.due ? 'Residuo ' + formatMoney(state.due, current.currency) : '');
    } catch (error) { status.textContent = error.message; }
  };
  for (const control of [amount, paid, code]) control.addEventListener('input', preview);
  preview();
  return el('div', { class: 'stack small-gap' }, group(field('Importo totale', amount), field('Valuta', code)),
    field('Importo pagato', paid, 'Lascia vuoto se il pagamento è da indicare.'), status);
}

function costFrom(data) {
  return createCost(data.get('amount') ?? '', data.get('paid') ?? '', data.get('currency') ?? defaultCurrency());
}

async function checkCostChange(before, after) {
  if (before?.paid == null) return true;
  if (after?.paid != null && before.currency === after.currency) return true;
  return confirmAction('Modificare il pagamento registrato?', after?.paid == null
    ? 'Il pagamento registrato verrà rimosso.'
    : 'Verifica che l’importo pagato sia corretto nella nuova valuta.', 'Conferma modifica', false);
}

export function editCost(ctx, item) {
  const box = dialog('Costo e pagamento', form(async data => {
    try {
      const cost = costFrom(data);
      if (!await checkCostChange(item.cost, cost)) return;
      await ctx.repo.saveItem({ ...item, cost });
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Costo aggiornato.');
    } catch (error) { throw ctx.formError(error); }
  }, costFields(item.cost), submit('Salva costo')));
}

function legForm(leg, onRemove) {
  const wrap = el('fieldset', { class: 'sub-panel', 'data-leg': leg.id });
  const key = name => leg.id + ':' + name;
  const pair = (prefix, label) => dateTime(key(prefix), label, leg[prefix + 'Date'], leg[prefix + 'Time']);
  const text = (name, label) => field(label, input(key(name), leg[name], { maxlength: 250 }));
  wrap.append(el('legend', {}, 'Tratta'),
    group(field('Mezzo', select(key('mode'), leg.mode, options(modes, 'Non indicato'))), field('Ruolo', select(key('role'), leg.role, options(roles, 'Non indicato')))),
    group(text('from', 'Da'), text('to', 'A')),
    pair('depart', 'Partenza'), pair('arrive', 'Arrivo'),
    el('details', { class: 'disclosure', open: Boolean(leg.departZone || leg.arriveZone || leg.carrier || leg.number || leg.reference || leg.details) },
      el('summary', {}, 'Fusi e specifiche'),
      group(text('departZone', 'Fuso di partenza'), text('arriveZone', 'Fuso di arrivo')),
      muted('Facoltativi. Usa nomi come Europe/Rome o Asia/Tokyo.'),
      group(text('carrier', 'Vettore'), text('number', 'Numero')),
      text('reference', 'Riferimento'), field('Specifiche', area(key('details'), leg.details, { rows: 2 }))),
    action('Rimuovi tratta', async () => {
      if ([...wrap.querySelectorAll('input, select, textarea')].some(control => clean(control.value)) &&
          !await confirmAction('Rimuovere la tratta?', 'I dati di questa tratta verranno rimossi al salvataggio.', 'Rimuovi tratta')) return;
      wrap.remove();
      onRemove();
    }, { class: 'plain danger' }));
  return wrap;
}

function stayForm(stay) {
  return el('fieldset', { class: 'sub-panel' }, el('legend', {}, 'Soggiorno'),
    group(field('Località', input('city', stay.city)), field('Indirizzo', input('address', stay.address))),
    dateTime('in', 'Check-in', stay.inDate, stay.inTime), dateTime('out', 'Check-out', stay.outDate, stay.outTime),
    field('Riferimento prenotazione', input('reference', stay.reference)),
    field('Trattamento', select('board', stay.board, options(boards, 'Non indicato'))),
    field('Dettagli del trattamento', input('boardDetails', stay.boardDetails)));
}

export function itemEditor(ctx, original) {
  const { trip, data } = ctx;
  const query = ctx.route.query;
  const note = data.notes.find(row => row.id === query.get('note'));
  const originType = query.get('type');
  const type = Object.hasOwn(profiles, originType ?? '') ? originType : 'generic';
  const base = original ?? newItem(trip.id, data.category(query.get('category'))?.id ?? data.general.id, {
    type, primary: query.has('primary'), itinerary: query.has('date') || query.has('plan'), startDate: query.get('date'),
    title: note ? note.text.split(/\r?\n/)[0].slice(0, 300) : '', notes: note?.text ?? null
  });
  const label = original ? 'Modifica informazione' : note ? 'Trasforma in informazione' : 'Nuova informazione';
  const typePicker = select('type', base.type, Object.entries(profiles));
  const name = input('title', base.title, { required: true, maxlength: 300, 'data-focus': 'item-title' });
  const category = select('category', base.categoryId, [...data.categories.map(row => [row.id, row.name]), ['new', '+ Nuova categoria']]);
  const categoryField = field('Nome nuova categoria', input('categoryName', '', { maxlength: 120 }));
  categoryField.hidden = true;
  category.addEventListener('change', () => { categoryField.hidden = category.value !== 'new'; if (!categoryField.hidden) categoryField.querySelector('input').focus(); });
  const files = input('attachments', '', { type: 'file', multiple: true });
  const fileSelection = el('p', { class: 'muted', role: 'status' });
  files.addEventListener('change', () => {
    fileSelection.textContent = [...files.files].map(file => file.name + ' · ' + humanSize(file.size) +
      (file.size > limits.warning ? ' (file grande)' : '')).join(' • ');
  });
  const blocks = {
    dates: el('div', { class: 'stack small-gap' }, dateTime('start', 'Data iniziale', base.startDate, base.startTime),
      dateTime('end', 'Data finale', base.endDate, base.endTime), check('Inserisci in Da programmare se manca una data', 'itinerary', base.itinerary)),
    cost: costFields(base.cost), check: field('Stato checkbox', select('check', base.check === null ? 'false' : String(base.check), [
      ['', 'Assente'], ['false', 'Da fare'], ['true', 'Completata']
    ])),
    notes: field('Note', area('notes', base.notes)),
    place: field('Luogo', input('place', base.place)),
    link: el('div', { class: 'stack small-gap' }, field('Indirizzo web', input('link', base.link, { inputmode: 'url', placeholder: 'https://' })),
      field('Testo del link', input('linkLabel', base.linkLabel))),
    files: el('div', {}, field('Carica file', files, 'Qualsiasi tipo di file. Lo spazio disponibile dipende dal dispositivo.'), fileSelection,
      original && ctx.data.attachments(original.id).length > 0 && muted(countLabel(ctx.data.attachments(original.id).length, 'allegato già salvato', 'allegati già salvati')))
  };
  const active = new Set([query.get('field'), base.startDate || base.endDate || base.startTime || base.endTime || base.itinerary ? 'dates' : null,
    base.cost ? 'cost' : null, base.check !== null ? 'check' : null, base.notes ? 'notes' : null, base.place ? 'place' : null,
    base.link ? 'link' : null, original && ctx.data.attachments(original.id).length ? 'files' : null].filter(Boolean));
  const toggles = el('div', { class: 'chips', role: 'group', 'aria-label': 'Aggiungi dettagli' });
  const details = [];
  for (const [key, text] of Object.entries(detailFields)) {
    const body = el('div', { class: 'sub-panel', id: 'editor-' + key, hidden: !active.has(key) }, blocks[key]);
    const toggle = action(text, () => {
      body.hidden = !body.hidden;
      if (!body.hidden) {
        if (key === 'check' && !active.has(key) && body.querySelector('select').value) ctx.markDirty();
        active.add(key);
      }
      toggle.setAttribute('aria-expanded', String(!body.hidden));
    }, { class: 'chip', attrs: { 'aria-expanded': String(active.has(key)), 'aria-controls': body.id } });
    const clear = action('Rimuovi campo', async () => {
      if (key === 'cost' && base.cost?.paid != null && !await checkCostChange(base.cost, null)) return;
      for (const control of blocks[key].querySelectorAll('input,textarea,select')) {
        if (control.type === 'checkbox') control.checked = false;
        else if (control.name === 'currency') control.value = defaultCurrency();
        else control.value = '';
        control.dispatchEvent(new Event('input'));
        if (control.type === 'file') control.dispatchEvent(new Event('change'));
      }
      active.delete(key);
      ctx.markDirty();
      body.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }, { class: 'plain' });
    body.prepend(el('div', { class: 'section-heading' }, el('h3', {}, text), clear));
    toggles.append(toggle);
    details.push(body);
  }
  const legs = el('div', { class: 'stack small-gap' });
  const appendLeg = leg => legs.append(legForm(leg, ctx.markDirty));
  for (const leg of base.legs.length ? base.legs : [newLeg()]) appendLeg(leg);
  const transit = el('div', { class: 'stack small-gap', hidden: base.type !== 'transport' },
    check('Trasporto principale del viaggio', 'primary', base.primary), legs,
    action('Aggiungi tratta', () => appendLeg(newLeg()), { class: 'secondary', icon: 'plus' }));
  const lodging = el('div', { hidden: base.type !== 'stay' }, stayForm(base.stay ?? newStay()));
  let liveType = base.type;
  typePicker.addEventListener('change', async () => {
    const next = typePicker.value;
    const specialized = liveType === 'transport' ? transit : liveType === 'stay' ? lodging : null;
    if (specialized && [...specialized.querySelectorAll('input, textarea, select')].some(control =>
      control.type === 'checkbox' ? control.checked : Boolean(clean(control.value)))) {
      typePicker.disabled = true;
      const accepted = await confirmAction('Cambiare profilo?', 'Al salvataggio resteranno i campi comuni e verranno rimossi i dettagli del profilo precedente.', 'Cambia profilo', false);
      typePicker.disabled = false;
      if (!accepted) { typePicker.value = liveType; return; }
    }
    liveType = next;
    transit.hidden = next !== 'transport';
    lodging.hidden = next !== 'stay';
  });
  const save = submit('Salva informazione', { disabled: !clean(name.value) });
  name.addEventListener('input', () => { save.disabled = !clean(name.value); });
  const content = form(async values => {
    try {
      const get = key => optional(values.get(key));
      const url = get('link');
      requireValue(!url || safeLink(url), 'Inserisci un link HTTP o HTTPS valido.');
      const itemType = values.get('type');
      const newCategory = category.value === 'new' ? record({ tripId: trip.id, name: clean(values.get('categoryName')),
        color: 'petrolio', icon: 'folder', isGeneral: false, intro: null, order: 0 }) : null;
      if (newCategory) requireValue(newCategory.name, 'Inserisci il nome della nuova categoria.');
      const saved = { ...base, title: clean(values.get('title')), type: itemType,
        categoryId: newCategory?.id ?? values.get('category'), place: get('place'), notes: get('notes'),
        link: url ? safeLink(url) : null, linkLabel: url ? get('linkLabel') : null, check: active.has('check') && get('check') ? get('check') === 'true' : null,
        startDate: get('startDate'), startTime: get('startTime'), endDate: get('endDate'), endTime: get('endTime'),
        itinerary: values.has('itinerary'), cost: costFrom(values), primary: itemType === 'transport' && values.has('primary'),
        legs: itemType === 'transport' ? [...legs.children].map(node => {
          const id = node.dataset.leg;
          return Object.fromEntries(Object.keys(newLeg()).map(key => [key, key === 'id' ? id : get(id + ':' + key) ?? '']));
        }).filter(leg => Object.entries(leg).some(([key, value]) => key !== 'id' && value)) : [],
        stay: itemType === 'stay' ? Object.fromEntries(Object.keys(newStay()).map(key => [key, get(key) ?? ''])) : null
      };
      if (saved.startDate || saved.endDate) saved.legacyDayId = null;
      validateRecord('items', saved);
      if (!await checkCostChange(original?.cost, saved.cost)) return;
      if (note && !await confirmAction('Trasformare l’appunto?', 'Dopo il salvataggio troverai il testo nella nuova informazione.', 'Trasforma appunto', false)) return;
      const prepared = await prepareFiles([...files.files], { hash: false });
      await ctx.repo.saveItem(saved, { creating: !original, files: prepared, noteId: note?.id, noteRevision: note?.revision ?? 0, category: newCategory, base: original });
      await ctx.saved(note ? 'Appunto trasformato.' : 'Informazione salvata.', tripPath(trip.id, 'notes'), original ? infoUrl(trip.id, original.id) : null);
    } catch (error) { throw ctx.formError(error); }
  }, group(field('Profilo', typePicker), field('Categoria', category)), categoryField, field('Titolo', name), transit, lodging,
  el('div', { class: 'stack small-gap' }, el('h2', { class: 'label-heading' }, 'Aggiungi dettagli'), toggles), details, toolbar(save));
  ctx.watchForm(content);
  return [label, el('div', { class: 'stack narrow' }, title(label, trip.name), el('div', { class: 'panel form-panel' }, content))];
}

function detailsBlock(heading, pairs) {
  const nonempty = pairs.filter(([, value]) => value !== '' && value != null && value !== false);
  if (!nonempty.length) return null;
  return el('section', { class: 'panel section-panel' }, sectionTitle(heading),
    el('dl', { class: 'facts' }, nonempty.map(([key, value]) => el('div', {}, el('dt', {}, key), el('dd', {}, value)))));
}

export function itemDetail(ctx, item) {
  const edit = infoUrl(ctx.trip.id, item.id, true);
  const linked = ctx.data.attachments(item.id);
  const stay = item.stay;
  const nn = stay && nights(stay.inDate, stay.outDate);
  const state = item.cost && payment(item.cost);
  const safe = safeLink(item.link);
  const moment = (date, time) => join(fullDate(date), time);
  const schedule = tripPath(ctx.trip.id, 'itinerary');
  return [item.title, el('div', { class: 'stack narrow' }, title(item.title, join(ctx.data.category(item.categoryId)?.name, profiles[item.type]),
    menu('Menu informazione', [menuLink('Modifica', edit), menuLink('Aggiungi dettagli', edit),
      menuButton('Elimina informazione', () => removeItem(ctx, item, () => ctx.back(tripPath(ctx.trip.id, 'notes'))), true)])),
  toolbar(nav('Modifica', edit, { class: 'button primary', icon: 'edit' }),
    typeof item.check === 'boolean' && action(item.check ? 'Completata' : 'Segna come completata', () => ctx.run(async () => {
      await ctx.repo.saveItem({ ...item, check: !item.check }); await ctx.refresh(); ctx.redraw();
    }), { icon: 'check' })),
  item.legs.map(leg => {
    const delta = leg.departDate && leg.arriveDate ? difference(leg.departDate, leg.arriveDate) : 0;
    const arrivalHint = delta > 0 ? ' (+' + delta + ')' : delta < 0 ? ' (' + delta + ')' : '';
    return detailsBlock(legTitle(leg, 'Tratta'), [
      ['Mezzo e ruolo', legLabel(leg)], ['Partenza', join(moment(leg.departDate, leg.departTime), leg.departZone)],
      ['Arrivo', join(moment(leg.arriveDate, leg.arriveTime), leg.arriveZone) + arrivalHint],
      ['Vettore', join(leg.carrier, leg.number)], ['Riferimento', leg.reference], ['Specifiche', leg.details]
    ]);
  }),
  stay && detailsBlock('Soggiorno', [
    ['Località', stay.city], ['Indirizzo', stay.address], ['Check-in', moment(stay.inDate, stay.inTime)], ['Check-out', moment(stay.outDate, stay.outTime)],
    ['Durata', nn !== null ? countLabel(nn, 'notte', 'notti') : null], ['Riferimento', stay.reference], ['Trattamento', join(boards[stay.board], stay.boardDetails)]
  ]),
  detailsBlock('Informazioni', [['Luogo', item.place], ['Data iniziale', moment(item.startDate, item.startTime)],
    ['Data finale', moment(item.endDate, item.endTime)], ['Itinerario', item.itinerary && !item.startDate ? nav('Da programmare', tripPath(ctx.trip.id, 'itinerary/planning'), { class: 'text-link' }) : null],
    ['Link', safe && el('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', class: 'text-link' }, item.linkLabel || safe)]]),
  state && el('section', { class: 'panel section-panel' }, sectionTitle('Costo e pagamento', action('Modifica costo', () => editCost(ctx, item), { class: 'plain' })),
    el('div', { class: 'detail-amount' }, formatMoney(item.cost.amount, item.cost.currency)), muted(join(state.label,
      item.cost.paid != null && state.state !== 'paid' ? 'Pagato ' + formatMoney(item.cost.paid, item.cost.currency) : null,
      state.due ? 'Residuo ' + formatMoney(state.due, item.cost.currency) : null))),
  item.notes && el('section', { class: 'panel section-panel' }, sectionTitle('Note'), el('p', { class: 'prose' }, item.notes)),
  el('section', { class: 'panel section-panel' }, sectionTitle('Allegati', action('Aggiungi allegati', () => uploadDialog(ctx, item.id), { icon: 'plus', class: 'plain' })),
    linked.length ? watchFileRows(ctx, list(linked.map(file => fileRow(ctx, file, { controls: true })))) : muted('Nessun allegato.')),
  item.legacy && el('details', { class: 'panel section-panel disclosure' }, el('summary', {}, 'Dati originali di Ithaca'), el('pre', { class: 'legacy-data' }, JSON.stringify(item.legacy, null, 2))),
  toolbar(...Object.entries(detailFields).filter(([key]) => key === 'cost' ? !item.cost : key === 'notes' ? !item.notes : key === 'place' ? !item.place :
    key === 'link' ? !item.link : key === 'check' ? item.check === null : key === 'dates' ? !item.startDate && !item.endDate : false)
    .map(([key, label]) => nav(label, withQuery(edit, { field: key }), { class: 'button secondary', icon: 'plus' }))))];
}
