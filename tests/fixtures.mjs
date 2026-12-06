import { emptyRecords, record, generalCategory, newItem, newLeg, newStay } from '../src/model.js';
import { addDays, today } from '../src/dates.js';

export function samplePdf(megabytes = 0, pages = 1) {
  const start = '%PDF-1.4\n';
  const pageRefs = Array.from({ length: pages }, (_, page) => 4 + 2 * page);
  const chunks = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pageRefs.map(ref => ref + ' 0 R').join(' ') + '] /Count ' + pages + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  for (const [page, ref] of pageRefs.entries()) {
    const stream = 'BT /F1 23 Tf 52 722 Td (Ithaca Next - Prenotazione) Tj 0 -43 Td /F1 13 Tf (Documento di prova per il viaggio.) Tj 0 -24 Td (Pagina ' +
      (page + 1) + ' di ' + pages + ') Tj ET\n';
    chunks.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (ref + 1) + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  let doc = start;
  const offsets = [0];
  for (const [i, body] of chunks.entries()) {
    offsets.push(doc.length);
    doc += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  }
  if (megabytes) doc += ('%' + ' '.repeat(998) + '\n').repeat(megabytes * 1_000);
  const xref = doc.length;
  doc += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' +
    offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(doc);
}

export function samplePng() {
  const bytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=';
  return Uint8Array.from(atob(bytes), char => char.charCodeAt(0));
}

export function demo(anchor = today(), photo = null) {
  const records = emptyRecords();
  const blobs = new Map();
  const date = offset => addDays(anchor, offset);
  const specs = [
    ['Parigi', 'terracotta', -2, 4], ['Giappone', 'blu_notte', 18, 30], ['Sud America', 'oliva', 82, 102],
    ['Weekend in Toscana', 'terra', -32, -30], ['Islanda', 'lavanda', null, null],
    ['Lisbona', 'petrolio', 44, null], ['Oslo', 'terra', null, 36]
  ];
  const rows = new Map();
  for (const [name, color, start, end] of specs) {
    const trip = record({ name, color, startDate: start == null ? null : date(start), endDate: end == null ? null : date(end) });
    const general = generalCategory(trip.id);
    records.trips.push(trip);
    records.categories.push(general);
    rows.set(name, { trip, general });
  }
  const { trip, general } = rows.get('Giappone');
  const cat = (name, icon, color) => {
    const category = record({ tripId: trip.id, name, icon, color, intro: null, isGeneral: false, order: records.categories.length });
    records.categories.push(category);
    return category.id;
  };
  const flights = cat('Voli', 'plane', 'blu_notte');
  const lodging = cat('Alloggi', 'bed', 'terra');
  const visits = cat('Musei e templi', 'book', 'terracotta');
  const checklist = cat('Prima di partire', 'check', 'oliva');
  const item = (categoryId, fields) => {
    const row = newItem(trip.id, categoryId, { order: records.items.length, ...fields });
    records.items.push(row);
    return row;
  };
  const flight = item(flights, { type: 'transport', title: 'Voli A/R per il Giappone', primary: true,
    cost: { amount: 125000, paid: 125000, currency: 'EUR' }, legs: [
      { ...newLeg(), mode: 'flight', role: 'outbound', from: 'Roma', to: 'Tokyo', departDate: date(18), departTime: '14:30', departZone: 'Europe/Rome',
        arriveDate: date(19), arriveTime: '10:20', arriveZone: 'Asia/Tokyo' },
      { ...newLeg(), mode: 'flight', role: 'return', from: 'Osaka', to: 'Roma', departDate: date(30), departTime: '11:20', departZone: 'Asia/Tokyo',
        arriveDate: date(30), arriveTime: '19:45', arriveZone: 'Europe/Rome' }
    ] });
  item(flights, { type: 'transport', title: 'Shinkansen per Osaka', primary: true, cost: { amount: 14000, paid: null, currency: 'JPY' },
    legs: [{ ...newLeg(), mode: 'train', role: 'intermediate', from: 'Tokyo', to: 'Osaka', departDate: date(24), departTime: '09:00',
      arriveDate: date(24), arriveTime: '11:30', departZone: 'Asia/Tokyo', arriveZone: 'Asia/Tokyo' }] });
  const hotel = item(lodging, { type: 'stay', title: 'Hotel Shinjuku', cost: { amount: 48000, paid: 18000, currency: 'EUR' },
    stay: { ...newStay(), city: 'Tokyo', address: 'Shinjuku', inDate: date(19), inTime: '15:00', outDate: date(24), outTime: '11:00',
      board: 'breakfast', reference: 'HT-DEMO-1' }, notes: 'Camera matrimoniale. Richiedere un piano alto.' });
  item(lodging, { type: 'stay', title: 'Hotel Namba', cost: { amount: 47000, paid: 0, currency: 'EUR' },
    stay: { ...newStay(), city: 'Osaka', inDate: date(24), outDate: date(30), board: 'room' } });
  item(visits, { title: 'Tempio Sensō-ji', place: 'Asakusa', startDate: date(20), startTime: '09:00', itinerary: true });
  item(visits, { title: 'Pranzo ad Asakusa', startDate: date(20), startTime: '13:00', cost: { amount: 1500, paid: 1500, currency: 'JPY' } });
  item(visits, { title: 'Passeggiata lungo il Sumida', startDate: date(20), itinerary: true });
  item(visits, { title: 'Giornata a Nara', itinerary: true });
  item(visits, { title: 'Passeggiata prima del viaggio', startDate: date(17), itinerary: true });
  item(checklist, { title: 'Acquistare una eSIM', check: false });
  item(checklist, { title: 'Controllare il passaporto', check: true });
  item(general.id, { title: 'Assicurazione viaggio', cost: { amount: 15000, paid: null, currency: 'EUR' } });
  records.notes.push(record({ tripId: trip.id, text: 'Controllare la possibilità di spedire le valigie da Tokyo a Osaka.' }));
  records.notes.push(record({ tripId: trip.id, text: 'Valutare una giornata a Nara partendo da Osaka.' }));
  records.days.push(record({ tripId: trip.id, date: date(20), relative: null, place: 'Tokyo', notes: 'Quartieri di Asakusa e Sumida.' }));

  const paris = rows.get('Parigi');
  const parisHotel = newItem(paris.trip.id, paris.general.id, { type: 'stay', title: 'Hôtel du Quartier Latin',
    stay: { ...newStay(), city: 'Parigi', inDate: date(-2), outDate: date(4), board: 'breakfast' } });
  records.items.push(parisHotel);
  records.items.push(newItem(paris.trip.id, paris.general.id, { type: 'transport', title: 'Treno da Milano', primary: true,
    legs: [{ ...newLeg(), mode: 'train', role: 'outbound', from: 'Milano', to: 'Parigi', departDate: date(-2), departTime: '07:10',
      arriveDate: date(-2), arriveTime: '14:25', departZone: 'Europe/Rome', arriveZone: 'Europe/Paris' }] }));
  const docs = ['Biglietti A-R.pdf', 'Carta d’imbarco.pdf', 'Prenotazione Shinjuku.pdf', 'Conferma pagamento.pdf',
    'Camera.png', 'Conferma Namba.pdf', 'Polizza viaggio.pdf', 'Numeri utili.pdf', 'Mappa del quartiere.png'];
  docs.forEach((name, i) => {
    const image = name.endsWith('.png');
    const blob = new Blob([image ? samplePng() : samplePdf()], { type: image ? 'image/png' : 'application/pdf' });
    const row = record({ tripId: trip.id, itemId: i < 2 ? flight.id : i < 5 ? hotel.id : null, name, originalName: name,
      label: i >= 6 ? 'Documenti di viaggio' : null, mime: blob.type, size: blob.size });
    records.files.push(row);
    blobs.set(row.id, blob);
  });
  if (photo) {
    const cover = record({ tripId: paris.trip.id, mime: photo.type, size: photo.size });
    records.covers.push(cover);
    blobs.set(cover.id, photo);
  }
  return { records, blobs, trip, flight, hotel, anchor, date, rows };
}
