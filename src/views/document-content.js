import { requireValue } from '../model.js';
import { el, field, muted, select } from '../ui.js';

const textBytes = 2 * 1024 * 1024;
const officeBytes = 24 * 1024 * 1024;
const maxRows = 250;
const maxColumns = 40;
const decoder = new TextDecoder();
const elements = (node, name) => [...(node?.getElementsByTagNameNS('*', name) ?? [])];
const direct = (node, name) => [...node.children].filter(child => child.localName === name);

function xml(bytes) {
  if (!bytes) return null;
  const source = decoder.decode(bytes);
  requireValue(!/<!\s*(?:DOCTYPE|ENTITY)/i.test(source), 'Il contenuto XML del documento non è supportato.');
  const parsed = new DOMParser().parseFromString(source, 'application/xml');
  requireValue(!elements(parsed, 'parsererror').length, 'Il contenuto XML del documento è danneggiato.');
  return parsed;
}

async function officeParts(blob, pattern) {
  requireValue(blob.size <= officeBytes, 'Il documento è troppo grande per l’anteprima.');
  const { unzipSync } = await import('../../vendor/fflate-0.8.2.mjs');
  let total = 0;
  let entries = 0;
  const names = new Set();
  return unzipSync(new Uint8Array(await blob.arrayBuffer()), { filter(entry) {
    requireValue(++entries <= 10_000, 'Il documento contiene troppi elementi per l’anteprima.');
    if (!pattern.test(entry.name)) return false;
    total += entry.originalSize;
    requireValue(!names.has(entry.name) && total <= officeBytes, 'Anteprima oltre i limiti di memoria.');
    names.add(entry.name);
    return true;
  } });
}

function grid(rows) {
  if (!rows.length) return muted('Nessuna cella da mostrare.');
  return el('div', { class: 'document-grid' }, el('table', {}, el('tbody', {}, rows.map(row =>
    el('tr', {}, Array.from(row, value => el('td', {}, value ?? '')))))));
}

function csv(text) {
  const head = text.match(/^(?:"(?:[^"]|"")*"|[^"\r\n])*/)?.[0] ?? '';
  const plain = head.replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = [',', ';', '\t'].sort((a, b) => plain.split(b).length - plain.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length && rows.length < maxRows; index++) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') { cell += '"'; index++; }
    else if (char === '"' && (quoted || !cell.length)) quoted = !quoted;
    else if (!quoted && (char === delimiter || char === '\n' || char === '\r')) {
      if (row.length < maxColumns) row.push(cell);
      cell = '';
      if (char !== delimiter) {
        rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index++;
      }
    } else cell += char;
  }
  if (rows.length < maxRows && (row.length || cell)) rows.push([...row, cell].slice(0, maxColumns));
  return grid(rows);
}

function sheetTarget(target) {
  const path = target?.startsWith('/') ? target.slice(1) : 'xl/' + target;
  return /^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path) ? path : null;
}

async function workbook(blob) {
  const parts = await officeParts(blob, /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[A-Za-z0-9_.-]+\.xml)$/);
  const relationships = new Map(elements(xml(parts['xl/_rels/workbook.xml.rels']), 'Relationship')
    .filter(node => node.getAttribute('TargetMode') !== 'External')
    .map(node => [node.getAttribute('Id'), sheetTarget(node.getAttribute('Target'))]));
  const sheets = elements(xml(parts['xl/workbook.xml']), 'sheet').map(node => {
    const id = [...node.attributes].find(attribute => attribute.localName === 'id')?.value;
    return { label: node.getAttribute('name'), path: relationships.get(id) };
  }).filter(sheet => sheet.path && parts[sheet.path]);
  requireValue(sheets.length, 'Nessun foglio leggibile nel documento.');
  const strings = elements(xml(parts['xl/sharedStrings.xml']), 'si').map(node => elements(node, 't').map(text => text.textContent).join(''));
  const selector = select('sheet', '0', sheets.map((sheet, index) => [String(index), sheet.label || 'Foglio ' + (index + 1)]));
  const output = el('div', { class: 'document-grid-container' });
  function draw() {
    const sheet = xml(parts[sheets[Number(selector.value)].path]);
    const rows = elements(sheet, 'row').slice(0, maxRows).map(row => {
      const values = [];
      for (const cell of direct(row, 'c')) {
        const letters = /^[A-Z]+/.exec(cell.getAttribute('r') ?? '')?.[0];
        const column = letters ? [...letters].reduce((number, c) => number * 26 + c.charCodeAt(0) - 64, 0) - 1 : values.length;
        if (column >= maxColumns) continue;
        const value = direct(cell, 'v')[0]?.textContent ?? '';
        const type = cell.getAttribute('t');
        values[column] = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ?
          elements(cell, 't').map(text => text.textContent).join('') : value;
      }
      return values;
    });
    output.replaceChildren(grid(rows));
  }
  selector.addEventListener('change', () => {
    try { draw(); } catch { output.replaceChildren(muted('Il foglio non è leggibile. Puoi scaricare l’originale.')); }
  });
  draw();
  return el('div', { class: 'document-grid-container stack' }, field('Foglio', selector), output);
}

export async function documentContent(file, blob, mime) {
  const name = file.originalName || file.name;
  if (mime === 'text/html' || mime === 'application/xhtml+xml' || /\.x?html?$/i.test(name)) return null;
  if (/\.docx$/i.test(name) || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const parts = await officeParts(blob, /^word\/document\.xml$/);
    const paragraphs = elements(xml(parts['word/document.xml']), 'p')
      .map(node => elements(node, 't').map(text => text.textContent).join('')).slice(0, 1000);
    requireValue(paragraphs.length, 'Nessun testo leggibile nel documento.');
    return el('div', { class: 'document-text' }, paragraphs.map(value => el('p', {}, value)));
  }
  if (/\.xlsx$/i.test(name) || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return workbook(blob);
  const table = mime === 'text/csv' || /\.csv$/i.test(name);
  if (table || mime.startsWith('text/') || mime === 'application/json' || /\.(?:txt|log|json|jsonl|md|ini|yaml|yml|xml|tsv)$/i.test(name)) {
    const bytes = new Uint8Array(await blob.slice(0, textBytes).arrayBuffer());
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding).decode(bytes);
    requireValue(!text.includes('\0'), 'Il contenuto non è leggibile come testo.');
    return el('div', { class: 'document-grid-container stack' }, table ? csv(text) : el('pre', { class: 'document-text' }, text),
      (table || blob.size > textBytes) && muted(table ? 'Anteprima delle prime 250 righe e 40 colonne.' : 'Anteprima dei primi 2 MiB.'));
  }
  return null;
}
