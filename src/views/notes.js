import { tripPath, withQuery } from '../router.js';
import { clean, optional, palette, categoryIcons, record, requireValue } from '../model.js';
import { shortDate } from '../dates.js';
import { formatMoney } from '../money.js';
import { categorySuggestions, matches } from '../projections.js';
import { attachmentsBadge, infoUrl, newInfo } from './trips.js';
import { el, icon, action, nav, title, sectionTitle, muted, empty, input, area, select, field, group, submit, line, list,
  toolbar, join, countLabel, menu, menuButton, menuLink, form, confirmAction, dialog, chips, when } from '../ui.js';

const categoryPath = (tripId, id) => tripPath(tripId, 'notes/category/' + id);
const searchInput = (name, value, label) => input(name, value, { type: 'search', placeholder: label, 'aria-label': label, class: 'search-input', 'data-focus': name });

export function categoryDialog(ctx, category) {
  const tripId = ctx.trip.id;
  const suggestions = category ? [] : categorySuggestions(ctx.snapshot, tripId).filter(row => !row.hidden);
  const suggest = el('div', { class: 'chips' });
  const name = input('name', category?.name, { required: true, maxlength: 120, readonly: category?.isGeneral, autofocus: true });
  const color = select('color', category?.color ?? 'petrolio', Object.entries(palette).map(([key, data]) => [key, data[0]]));
  const symbol = select('icon', category?.icon ?? 'folder', Object.entries(categoryIcons));
  const update = () => suggest.replaceChildren(...suggestions.filter(row => matches(name.value, row.name)).slice(0, 7).map(row =>
    action(row.name, () => { name.value = row.name; color.value = row.color; symbol.value = row.icon; suggest.replaceChildren(); }, { class: 'chip' })));
  name.addEventListener('input', update);
  update();
  const fields = form(async data => {
    try {
      const row = { ...(category ?? record({ tripId, isGeneral: false, order: 0 })), name: clean(data.get('name')),
        color: data.get('color'), icon: data.get('icon'), intro: optional(data.get('intro')) };
      await ctx.repo.saveCategory(row, !category, category);
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast(category ? 'Categoria aggiornata.' : 'Categoria creata.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Nome', name), suggestions.length ? suggest : null,
  group(field('Colore', color), field('Icona', symbol)), field('Introduzione', area('intro', category?.intro)), submit('Salva categoria'));
  const box = dialog(category ? 'Modifica categoria' : 'Nuova categoria', fields);
}

async function removeCategory(ctx, category) {
  const count = ctx.data.items.filter(row => row.categoryId === category.id).length;
  if (!await confirmAction('Eliminare la categoria?', 'Le ' + countLabel(count, 'informazione', 'informazioni') + ' passeranno a Generale.', 'Elimina categoria')) return;
  await ctx.run(async () => {
    await ctx.repo.deleteCategory(ctx.trip.id, category.id);
    await ctx.refresh();
    if (ctx.route.parts[3] === 'category') ctx.back(tripPath(ctx.trip.id, 'notes/categories'));
    else ctx.redraw();
    ctx.toast('Categoria eliminata.');
  });
}

const changeOrder = (ctx, store, id, step) => ctx.run(async () => {
  await ctx.repo.reorder(store, ctx.trip.id, id, step);
  await ctx.refresh();
  ctx.redraw();
});

function categoryMenu(ctx, row) {
  return menu('Menu categoria ' + row.name, [
    menuButton('Modifica categoria', () => categoryDialog(ctx, row)),
    menuButton('Sposta su', () => changeOrder(ctx, 'categories', row.id, -1)),
    menuButton('Sposta giù', () => changeOrder(ctx, 'categories', row.id, 1)),
    !row.isGeneral && menuButton('Elimina categoria', () => removeCategory(ctx, row), true)
  ]);
}

export function itemMeta(item) {
  const date = item.startDate || item.legs[0]?.departDate || item.stay?.inDate;
  return join(item.place || item.stay?.city, shortDate(date), item.cost && formatMoney(item.cost.amount, item.cost.currency));
}

export async function removeItem(ctx, item, onDelete) {
  const files = ctx.data.attachments(item.id);
  if (!await confirmAction('Eliminare l’informazione?', 'Verrà eliminata “' + item.title + '”' +
    (files.length ? ' insieme a ' + countLabel(files.length, 'allegato', 'allegati') : '') + '.' + ctx.sharedDeletion(item.tripId), 'Elimina informazione')) return;
  await ctx.run(async () => {
    await ctx.repo.deleteItem(ctx.trip.id, item.id);
    await ctx.refresh();
    if (onDelete) onDelete();
    else ctx.redraw();
    ctx.toast('Informazione eliminata.');
  });
}

function moveCategory(ctx, item) {
  const box = dialog('Sposta informazione', form(async data => {
    try {
      await ctx.repo.saveItem({ ...item, categoryId: data.get('categoryId') });
      box.close();
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Informazione spostata.');
    } catch (error) { throw ctx.formError(error); }
  }, field('Categoria', select('categoryId', item.categoryId, ctx.data.categories.map(row => [row.id, row.name]))), submit('Sposta')));
}

export function itemRow(ctx, item, options = {}) {
  const checkbox = typeof item.check === 'boolean' ? input('check-' + item.id, 'yes', { type: 'checkbox', class: 'round-check', checked: item.check,
    'aria-label': 'Completa ' + item.title, 'data-focus': 'check-' + item.id, onChange: async event => {
      const control = event.target;
      const checked = control.checked;
      control.disabled = true;
      await ctx.run(async () => {
        await ctx.repo.saveItem({ ...item, check: checked });
        await ctx.refresh();
        ctx.redraw();
      }, () => { control.checked = item.check; control.disabled = false; });
    } }) : null;
  const itemMenu = options.controls ? menu('Menu informazione ' + item.title, [
    menuLink('Modifica', infoUrl(ctx.trip.id, item.id, true)),
    menuButton('Sposta in un’altra categoria', () => moveCategory(ctx, item)),
    menuButton('Sposta su', () => changeOrder(ctx, 'items', item.id, -1)),
    menuButton('Sposta giù', () => changeOrder(ctx, 'items', item.id, 1)),
    menuButton('Elimina', () => removeItem(ctx, item), true)
  ]) : null;
  return line(item.title, options.sub ?? itemMeta(item), infoUrl(ctx.trip.id, item.id),
    { before: checkbox, after: [attachmentsBadge(ctx, item), itemMenu, !options.controls && icon('right', 16)] });
}

export function categoriesHome(ctx) {
  const trip = ctx.trip;
  const search = searchInput('note-search', ctx.route.query.get('q') ?? '', 'Cerca categorie e informazioni');
  const results = el('div', { class: 'stack small-gap' });
  function populate() {
    const query = search.value;
    const shown = ctx.data.categories.filter(cat => matches(query, cat.name, cat.intro) ||
      ctx.data.items.some(item => item.categoryId === cat.id && matches(query, item.title)));
    results.replaceChildren(...(shown.length ? shown.map(cat => {
      const items = ctx.data.items.filter(item => item.categoryId === cat.id);
      const hits = query ? items.filter(item => matches(query, item.title)) : [];
      return el('div', { class: 'panel category-card' },
        line(cat.name, countLabel(items.length, 'informazione', 'informazioni'), categoryPath(trip.id, cat.id),
          { icon: cat.icon, color: cat.color, after: categoryMenu(ctx, cat) }), hits.length > 0 && list(hits.map(item => itemRow(ctx, item))));
    }) : [empty('Nessuna categoria trovata', 'Prova con un altro termine.')]));
  }
  search.addEventListener('input', () => { ctx.query({ q: search.value }); populate(); });
  populate();
  return ['Categorie e informazioni', el('div', { class: 'stack' }, title('Categorie e informazioni', trip.name),
    sectionTitle('Le tue categorie', action('Nuova categoria', () => categoryDialog(ctx), { icon: 'plus', class: 'plain' })),
    search, results)];
}

const filters = [['all', 'Tutte'], ['todo', 'Da fare'], ['done', 'Completate']];
const matchesCheck = (item, value) => value === 'all' || value === 'todo' && item.check === false || value === 'done' && item.check === true;
const filterCounts = (options, rows) => options.map(([key, text]) => [key, text + ' (' + rows.filter(row => matchesCheck(row, key)).length + ')']);

export function categoryView(ctx, row) {
  const category = row ?? ctx.data.general;
  const items = ctx.data.items.filter(item => item.categoryId === category.id);
  const active = ctx.route.query.get('filter') || 'all';
  const quick = input('title', '', { placeholder: 'Titolo dell’informazione', 'aria-label': 'Titolo dell’informazione', required: true,
    maxlength: 300, 'data-focus': 'quick-title' });
  const quickForm = form(async data => {
    try {
      const value = clean(data.get('title'));
      requireValue(value, 'Inserisci un titolo.');
      await ctx.repo.quickItem(ctx.trip.id, category.id, value);
      await ctx.refresh();
      ctx.query({ filter: 'all' });
      ctx.redraw('quick-title');
      ctx.toast('Informazione aggiunta.');
    } catch (error) { throw ctx.formError(error); }
  }, el('div', { class: 'inline-form' }, quick, submit('Aggiungi')));
  const visible = items.filter(item => matchesCheck(item, active));
  return [category.name, el('div', { class: 'stack' }, title(category.name, join(ctx.trip.name, countLabel(items.length, 'informazione', 'informazioni')), categoryMenu(ctx, category)),
    category.intro && el('p', { class: 'prose' }, category.intro),
    el('div', { class: 'panel form-panel compact' }, quickForm),
    items.some(item => item.check !== null) && chips('Filtra informazioni', filterCounts(filters, items), active,
      filter => { ctx.query({ filter }); ctx.redraw(); }),
    visible.length ? list(visible.map(item => itemRow(ctx, item, { controls: true }))) : empty('Nessuna informazione', 'Usa il campo qui sopra per aggiungerne una.'),
    toolbar(nav('Nuova informazione', newInfo(ctx.trip.id, { category: category.id }), { class: 'button secondary', icon: 'plus' })))];
}

export function checklist(ctx) {
  const rows = ctx.data.items.filter(row => row.check !== null);
  const active = ctx.route.query.get('filter') || 'todo';
  const visible = rows.filter(row => matchesCheck(row, active));
  return ['Cose da fare', el('div', { class: 'stack' }, title('Cose da fare', ctx.trip.name),
    chips('Filtra cose da fare', filterCounts(filters.slice(1), rows), active, filter => { ctx.query({ filter }); ctx.redraw(); }),
    visible.length ? ctx.data.categories.map(cat => {
      const assigned = visible.filter(row => row.categoryId === cat.id);
      return assigned.length ? el('section', { class: 'stack small-gap' }, sectionTitle(cat.name), list(assigned.map(item => itemRow(ctx, item)))) : null;
    }) : empty(active === 'done' ? 'Nessuna voce completata' : 'Nessuna voce da completare'),
    toolbar(nav('Aggiungi cosa da fare', newInfo(ctx.trip.id, { field: 'check' }), { class: 'button primary', icon: 'plus' })))];
}

function saveNote(ctx, data, existing) {
  const text = clean(data.get('text'));
  requireValue(text, 'Scrivi una nota.');
  return ctx.repo.saveNote({ ...(existing ?? record({ tripId: ctx.trip.id })), text }, !existing, existing);
}

function quickNoteDialog(ctx) {
  const text = area('text', '', { placeholder: 'Scrivi una nota…', required: true, autofocus: true });
  const editor = form(async data => {
    const close = box.querySelector('[aria-label="Chiudi"]');
    close.disabled = true;
    try {
      await saveNote(ctx, data);
      await ctx.refresh();
      ctx.clean();
      box.close();
      ctx.redraw('summary-add-note');
      ctx.toast('Nota salvata.');
    } catch (error) { throw ctx.formError(error); }
    finally { close.disabled = false; }
  }, field('Testo della nota', text), toolbar(submit('Salva'), action('Annulla', () => box.close())));
  const box = dialog('Aggiungi nota', editor);
  box.addEventListener('cancel', event => { if (editor.dataset.busy) event.preventDefault(); });
  box.addEventListener('close', () => { if (ctx.active()) ctx.clean(); }, { once: true });
  ctx.cleanup(() => { if (box.open) box.close(); });
  ctx.watchForm(editor);
}

export function notesSummary(ctx) {
  const path = tripPath(ctx.trip.id, 'notes');
  const recent = ctx.data.notes.slice(0, 2);
  const add = action('Aggiungi nota', () => quickNoteDialog(ctx), {
    class: 'plain', icon: 'plus', attrs: { 'data-focus': 'summary-add-note' }
  });
  return el('section', { class: 'panel section-panel summary-notes', 'aria-labelledby': 'summary-notes-title' },
    el('div', { class: 'section-heading' }, el('h2', { id: 'summary-notes-title' }, 'Note'),
      toolbar(add, recent.length > 0 && nav('Tutte le note', path, { class: 'button plain' }))),
    recent.length ? list(recent.map(note => {
      const text = note.text.replace(/\s+/gu, ' ').trim();
      const preview = text.length > 160 ? text.slice(0, 157).trimEnd() + '…' : text;
      return line(preview, el('time', { datetime: note.createdAt }, when(note.createdAt)),
        withQuery(path, { note: note.id }), { icon: 'edit', color: 'terracotta' });
    })) : muted('Nessuna nota inserita'));
}

export function quickNotes(ctx) {
  const tripId = ctx.trip.id;
  const path = tripPath(tripId, 'notes');
  const focusId = ctx.route.query.get('note');
  const editId = ctx.route.query.get('edit');
  const editing = ctx.data.notes.find(row => row.id === editId);
  const search = searchInput('quick-search', ctx.route.query.get('q') ?? '', 'Cerca nelle note');
  const results = el('div', { class: 'stack small-gap' });
  const inputArea = area('text', editing?.text ?? '', { placeholder: 'Scrivi una nota…', required: true, 'aria-label': 'Testo della nota', 'data-focus': 'quick-note' });
  const quickForm = form(async data => {
    try {
      await saveNote(ctx, data, editing);
      ctx.clean();
      ctx.query({ edit: null, note: null, q: null });
      await ctx.refresh();
      ctx.redraw('quick-note');
      ctx.toast('Nota salvata.');
    } catch (error) { throw ctx.formError(error); }
  }, inputArea, toolbar(submit(editing ? 'Salva modifiche' : 'Salva nota'), editing &&
    action('Annulla modifica', () => { ctx.clean(); ctx.query({ edit: null }); ctx.redraw(); })));
  ctx.watchForm(quickForm);
  const remove = async row => {
    if (!await confirmAction('Eliminare la nota?', 'La nota verrà rimossa dal viaggio.' + ctx.sharedDeletion(tripId), 'Elimina nota')) return;
    await ctx.run(async () => {
      await ctx.repo.deleteNote(tripId, row.id);
      await ctx.refresh();
      ctx.redraw();
      ctx.toast('Nota eliminata.');
    });
  };
  function populate() {
    const shown = ctx.data.notes.filter(row => matches(search.value, row.text));
    results.replaceChildren(...(shown.length ? shown.map(row => el('article', { class: 'panel note-card' + (row.id === focusId ? ' highlighted' : ''), id: 'note-' + row.id },
      el('div', { class: 'note-header' }, el('time', { datetime: row.createdAt }, when(row.createdAt)),
        menu('Menu nota', [menuLink('Modifica', withQuery(path, { edit: row.id })),
          menuLink('Trasforma in informazione', newInfo(tripId, { note: row.id })), menuButton('Elimina', () => remove(row), true)])),
      el('p', { class: 'prose' }, row.text))) : [empty('Nessuna nota', search.value ? 'Prova con un termine diverso.' : null)]));
  }
  search.addEventListener('input', () => { ctx.query({ q: search.value }); populate(); });
  populate();
  if (focusId || editId) requestAnimationFrame(() => (editId ? inputArea : document.getElementById('note-' + focusId))?.scrollIntoView({ block: 'center' }));
  return ['Note', el('div', { class: 'stack narrow' }, title('Note', ctx.trip.name),
    el('div', { class: 'panel form-panel' }, quickForm),
    toolbar(nav('Categorie e informazioni', tripPath(tripId, 'notes/categories'), { icon: 'folder' }),
      nav('Cose da fare', tripPath(tripId, 'notes/todo'), { icon: 'check' })), search, results)];
}
