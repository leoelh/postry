// Admin, second round: batched status changes, duplicates and merging,
// items data and downloads, print zips, the advance and WhatsApp templates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
const TOKENS = { 'own.e.r': claims('owner@example.com'), 'sta.f.f': claims('staff@example.com'), 'gho.s.t': claims('nobody@example.com') };
const WHO = { owner: 'own.e.r', staff: 'sta.f.f', ghost: 'gho.s.t' };
const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', note: '' };
const A3 = (id = 'atlas', qty = 1) => ({ type: 'catalog', id, size: 'a3', qty });
let n = 0;
const someone = () => ({ ...customer, name: `Client ${++n}`, phone: `06${String(10000000 + n * 7919).slice(-8)}` });

function shop(settings = {}) {
  const env = makeEnv({ ...DEFAULT_SETTINGS, ...settings }, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: TOKENS });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  const admin = (who, op, extra = {}) => env.post({ action: 'admin', op, idToken: WHO[who], ...extra });
  const order = (c = someone(), items = [A3()]) => env.post({ action: 'order', token: Math.random().toString(36), lang: 'fr', customer: c, items });
  const head = env.sheets.Orders.rows[0];
  const col = (name) => head.indexOf(name);
  const row = (id) => env.sheets.Orders.rows.find((r) => r[0] === id);
  return { env, admin, order, col, row };
}

test('updateStatuses: many orders in one call, found by ID even after the rows moved', () => {
  const { env, admin, order, col, row } = shop();
  const [a, b, c] = [order().id, order().id, order().id];
  // someone sorts the sheet: rows swap places
  const rows = env.sheets.Orders.rows;
  [rows[1], rows[3]] = [rows[3], rows[1]];
  const r = admin('staff', 'updateStatuses', { changes: [
    { orderId: a, status: 'Confirmed' }, { orderId: b, status: 'No answer' }, { orderId: c, status: 'Printing' },
    { orderId: a, status: 'Awaiting advance' }, // the last change of an order wins
    { orderId: 'PST-000000-GONE', status: 'Shipped' },
  ] });
  assert.equal(r.ok, true);
  const by = Object.fromEntries(r.results.map((x) => [x.orderId, x]));
  assert.equal(by['PST-000000-GONE'].error, 'not-found');
  assert.equal(by[a].order.status, 'Awaiting advance');
  assert.equal(row(a)[col('Status')], 'Awaiting advance');
  assert.equal(row(b)[col('Status')], 'No answer');
  assert.equal(row(c)[col('Status')], 'Printing');
  for (const id of [a, b, c]) {
    assert.equal(row(id)[col('Updated by')], 'staff@example.com');
    assert.ok(row(id)[col('Status updated at')], 'when');
    assert.match(row(id)[col('Status log')], /· New → \w[\w ]* · staff@example\.com$/);
  }
  assert.ok(!JSON.stringify(r).includes('cost'), 'staff answer: no costs');
  assert.equal(admin('staff', 'updateStatuses', { changes: [{ orderId: a, status: 'Lost' }] }).error, 'invalid');
  assert.equal(admin('staff', 'updateStatuses', { changes: [] }).error, 'invalid');
  assert.equal(admin('ghost', 'updateStatuses', { changes: [{ orderId: a, status: 'New' }] }).error, 'forbidden');
  assert.equal(row(a)[col('Status')], 'Awaiting advance', 'refused calls change nothing');
});

test('new orders: Items data, unticked Advance paid, and a duplicate flagged on arrival', () => {
  const { env, order, col, row } = shop();
  const first = order({ ...customer }, [A3('majorelle', 2), { type: 'iris', eyes: 2, qty: 1, format: 'duo' }]).id;
  const data = JSON.parse(row(first)[col('Items data')]);
  assert.deepEqual(data.map((d) => [d.pos, d.type, d.name, d.size, d.qty]), [[1, 'catalog', 'Majorelle', 'A3', 2], [2, 'iris', 'Iris Duo', 'A5', 1]]);
  assert.match(data[0].image, /^https:\/\/drive\.google\.com\/file\/d\//);
  assert.equal(row(first)[col('Advance paid')], false);
  assert.equal(row(first)[col('Flags')] ?? '', '');
  assert.equal(env.sheets.Orders.validations[`2,${col('Advance paid') + 1}`].kind, 'checkbox');

  // same phone typed another way, a few days later
  const again = order({ ...customer, name: 'S. Bennani', phone: '+212 6-12.34.56.78' }).id;
  assert.equal(row(again)[col('Flags')], `Possible duplicate of ${first}`);
  // same name (other case, accents) and city, other phone
  const third = order({ ...customer, name: 'SALMA  BÉNNANI', phone: '0700000001' }).id;
  assert.equal(row(third)[col('Flags')], `Possible duplicate of ${first}`);
  // another city: not a duplicate by name
  const other = order({ ...customer, city: 'Fès', phone: '0700000002' }).id;
  assert.equal(row(other)[col('Flags')] ?? '', '');
});

test('duplicates: 7 days for the phone, 24 h for name + city; "Not a duplicate" sticks', () => {
  const { env, admin, order, col, row } = shop();
  const a = order({ ...customer }).id;
  const b = order({ ...customer, name: 'Autre', phone: '06 12 34 56 78' }).id;
  const c = order({ ...customer, phone: '0700000003' }).id;
  const day = 864e5;
  const t0 = Date.parse('2026-12-01T10:00:00Z');
  row(a)[1] = new Date(t0); row(b)[1] = new Date(t0 + 6 * day); row(c)[1] = new Date(t0 + 2 * day);
  env.ctx.setupAdmin();
  assert.equal(row(b)[col('Flags')], `Possible duplicate of ${a}`, 'phone: 6 days');
  assert.equal(row(c)[col('Flags')], '', 'same name and city but 2 days later');
  row(b)[1] = new Date(t0 + 8 * day);
  env.ctx.setupAdmin();
  assert.equal(row(b)[col('Flags')], '', 'phone: 8 days is too far');

  row(b)[1] = new Date(t0 + day);
  env.ctx.setupAdmin();
  const r = admin('staff', 'notDuplicate', { id: b, of: a });
  assert.equal(r.ok, true);
  assert.deepEqual(r.orders[0].flags, []);
  assert.equal(row(b)[col('Flags')], `Not a duplicate of ${a}`);
  assert.equal(row(a)[col('Flags')], `Not a duplicate of ${b}`);
  env.ctx.setupAdmin();
  assert.equal(row(b)[col('Flags')], `Not a duplicate of ${a}`, 'never flagged again');
});

test('merge (owner): lines join the first order, prices recomputed, the duplicate is cancelled', () => {
  const { admin, order, col, row } = shop();
  const a = order({ ...customer }, [A3('atlas', 1)]).id; // 1 A3 = 179 + 35 delivery
  const b = order({ ...customer }, [A3('majorelle', 1)]).id;
  assert.equal(row(b)[col('Flags')], `Possible duplicate of ${a}`);
  assert.equal(admin('staff', 'merge', { id: b, into: a }).error, 'owner-only');
  const r = admin('owner', 'merge', { id: b, into: a });
  assert.equal(r.ok, true);
  // 2 A3 -> tier "2" (159 each), still below free delivery (3)
  assert.equal(row(a)[col('Total (MAD)')], 159 * 2 + 35);
  assert.equal(row(a)[col('Qty')], 2);
  assert.match(row(a)[col('Items')], /1 × Atlas Dusk · A3 · 30 × 40 cm · vertical = 159 MAD\n1 × Majorelle · A3 · 30 × 40 cm · vertical = 159 MAD\nDelivery: 35 MAD/);
  const data = JSON.parse(row(a)[col('Items data')]);
  assert.equal(data[1].from, b, 'the merged line still finds its files in its own order');
  assert.match(row(a)[col('Admin notes')], new RegExp(`Merged ${b} into this order`));
  assert.equal(row(b)[col('Status')], 'Cancelled');
  assert.equal(row(b)[col('Flags')], `Merged into ${a}`);
  assert.match(row(b)[col('Admin notes')], new RegExp(`Merged into ${a}`));
  assert.equal(r.orders[1].mergedInto, a);
  assert.deepEqual(r.orders[1].flags, []);
  assert.equal(admin('owner', 'merge', { id: b, into: a }).error, 'invalid', 'not twice');
});

test('older orders without Items data: lines read from the text and matched to Products', () => {
  const { admin, order, col, row } = shop();
  const id = order({ ...customer }, [A3('majorelle', 1)]).id;
  row(id)[col('Items data')] = '';
  const o = admin('staff', 'orders').orders.find((x) => x.id === id);
  assert.deepEqual(o.lines.map((l) => [l.type, l.name, l.size, l.qty]), [['catalog', 'Majorelle', 'A3', 1]]);
  assert.match(o.lines[0].thumb, /^https:\/\/lh3\.googleusercontent\.com\/d\/.+=w400$/);
});

function withFiles() {
  const s = shop();
  // the Majorelle product picture is a real file in Drive
  const pic = s.env.makeFile('Majorelle final.jpg', 'MAJORELLE-PRINT-FILE');
  s.env.sheets.Products.rows[1][6] = pic.getUrl();
  return s;
}

test('downloads: each line gives its files, named PST-…_SIZE_Name, in base64 chunks', () => {
  const { env, admin } = withFiles();
  const res = env.post({ action: 'order', token: 'f1', lang: 'fr', customer, items: [
    A3('majorelle', 1), { type: 'design', size: 'a4', qty: 1, fileName: 'Vacances.jpg' },
    { type: 'iris', eyes: 2, qty: 1, format: 'duo' },
  ] });
  const up = (name, data) => env.post({ action: 'upload', id: res.id, key: res.uploadKey, name, data: Buffer.from(data).toString('base64'), mime: 'image/jpeg' });
  up('02-design-A4-Vacances.jpg', 'MY-HOLIDAY');
  up('03-iris-1-Vous.jpg', 'EYE-ONE');
  up('03-iris-2-Partenaire.jpg', 'EYE-TWO');

  const files = (index) => admin('staff', 'itemFiles', { id: res.id, index }).files.map((f) => f.name);
  assert.deepEqual(files(0), [`${res.id}_A3_Majorelle.jpg`]);
  assert.deepEqual(files(1), [`${res.id}_A4_Custom-design.jpg`]);
  assert.deepEqual(files(2), [`${res.id}_A5_Iris-Duo_eye1.jpg`, `${res.id}_A5_Iris-Duo_eye2.jpg`]);
  const chunk = admin('staff', 'fileChunk', { id: res.id, index: 1, file: 0, offset: 0 });
  assert.equal(Buffer.from(chunk.data, 'base64').toString(), 'MY-HOLIDAY');
  assert.equal(chunk.next, null);
  assert.equal(admin('staff', 'fileChunk', { id: res.id, index: 9, file: 0 }).error, 'not-found');
  assert.equal(admin('ghost', 'itemFiles', { id: res.id, index: 0 }).error, 'forbidden');
});

test('order panel files: catalog lines carry their Drive link, itemFiles gives each upload its file id', () => {
  const { env, admin } = withFiles();
  const res = env.post({ action: 'order', token: 'f2', lang: 'fr', customer, items: [
    A3('majorelle', 1), { type: 'design', size: 'a4', qty: 1, fileName: 'Vacances.jpg' },
  ] });
  env.post({ action: 'upload', id: res.id, key: res.uploadKey, name: '02-design-A4-Vacances.jpg', data: Buffer.from('MY-HOLIDAY').toString('base64'), mime: 'image/jpeg' });
  const o = admin('staff', 'orders').orders.find((x) => x.id === res.id);
  assert.match(o.lines[0].image, /^https:\/\/drive\.google\.com\/file\/d\/[\w-]{20,}\//);
  assert.equal(o.lines[1].image, '', 'uploads have no link in the sheet');
  const [file] = admin('staff', 'itemFiles', { id: res.id, index: 1 }).files;
  assert.equal(Buffer.from(env.files.get(file.id).data).toString(), 'MY-HOLIDAY');
});

test('print zips: only Confirmed orders with the advance paid, copies per quantity, private chunks, 7-day clean-up', () => {
  const { env, admin, order } = withFiles();
  const ready = order({ ...customer }, [A3('majorelle', 2)]).id;
  const waiting = order(someone(), [A3('majorelle', 1)]).id;
  admin('staff', 'advanceReceived', { id: ready });
  admin('staff', 'updateStatuses', { changes: [{ orderId: waiting, status: 'Confirmed' }] }); // confirmed, but no advance

  const z = admin('staff', 'buildZip', { ids: [ready, waiting], size: 'A3' });
  assert.equal(z.ok, true);
  assert.equal(z.parts.length, 1);
  assert.deepEqual(z.missing, [{ orderId: waiting, name: 'not in the print queue' }]);
  const zip = env.files.get(z.parts[0].zipId);
  assert.deepEqual([...zip.entries], [`${ready}_A3_Majorelle_1of2.jpg`, `${ready}_A3_Majorelle_2of2.jpg`]);
  const c = admin('staff', 'zipChunk', { zipId: z.parts[0].zipId, offset: 0 });
  assert.equal(Buffer.from(c.data, 'base64').toString(), 'MAJORELLE-PRINT-FILEMAJORELLE-PRINT-FILE');
  assert.equal(admin('staff', 'buildZip', { ids: [ready], size: 'A4' }).parts.length, 0, 'no A4 in this order');

  // a file outside the zip folder can never be read through zipChunk
  const secret = env.makeFile('passport.jpg', 'SECRET');
  assert.equal(admin('staff', 'zipChunk', { zipId: secret.getId() }).error, 'not-found');

  // zips older than 7 days go to the bin
  zip.created = new Date(Date.now() - 8 * 864e5);
  env.ctx.cleanupZips();
  assert.equal(zip.trashed, true);
  assert.equal(admin('staff', 'zipChunk', { zipId: zip.getId() }).error, 'not-found');
  assert.ok(env.triggers.some((t) => t.fn === 'cleanupZips'), 'daily clean-up trigger');
});

test('print zips: photos of the same size in one order all get their own name', () => {
  const { env, admin } = withFiles();
  const res = env.post({ action: 'order', token: 'same', lang: 'fr', customer, items: [1, 2, 3].map((k) => ({ type: 'design', size: 'a4', qty: k === 3 ? 2 : 1, fileName: `IMG_${k}.jpg` })) });
  [1, 2, 3].forEach((k) => env.post({ action: 'upload', id: res.id, key: res.uploadKey, name: `0${k}-design-A4-IMG_${k}.jpg`, data: Buffer.from(`P${k}`).toString('base64'), mime: 'image/jpeg' }));
  admin('staff', 'advanceReceived', { id: res.id });
  const z = admin('staff', 'buildZip', { ids: [res.id], size: 'A4' });
  const base = `${res.id}_A4_Custom-design`;
  assert.deepEqual([...env.files.get(z.parts[0].zipId).entries], [`${base}.jpg`, `${base}_2.jpg`, `${base}_1of2.jpg`, `${base}_2of2.jpg`]);
});

test('advance received: ticked with amount and date, order moves to Confirmed (never backwards)', () => {
  const { admin, order, col, row } = shop({ advance_amount: 80 });
  const a = order().id;
  admin('staff', 'updateStatuses', { changes: [{ orderId: a, status: 'Awaiting advance' }] });
  const r = admin('staff', 'advanceReceived', { id: a });
  assert.equal(r.order.status, 'Confirmed');
  assert.equal(r.order.advancePaid, true);
  assert.equal(r.order.advanceAmount, 80);
  assert.ok(r.order.advanceDate);
  assert.equal(row(a)[col('Advance paid')], true);
  assert.match(row(a)[col('Status log')], /Awaiting advance → Confirmed · staff@example\.com$/);

  const b = order().id;
  admin('staff', 'updateStatuses', { changes: [{ orderId: b, status: 'Printing' }] });
  assert.equal(admin('staff', 'advanceReceived', { id: b, amount: 100 }).order.status, 'Printing');
  assert.equal(row(b)[col('Advance amount')], 100);
  // undo a wrong tap
  const u = admin('staff', 'update', { id: b, advancePaid: false });
  assert.equal(u.order.advancePaid, false);
  assert.equal(row(b)[col('Advance amount')], '');
});

test('WhatsApp: templates from the Messages tab, advance settings, and "WhatsApp sent"', () => {
  const { env, admin, order, col, row } = shop({ advance_amount: 80, advance_payment_info: 'CIH 1234' });
  const id = order().id;
  const all = admin('staff', 'orders');
  assert.deepEqual(all.advance, { amount: 80, info: 'CIH 1234' });
  assert.match(all.messages.New, /^Salam \{first name\} 👋/);
  assert.match(all.messages.New, /\{payment info\}/);
  assert.match(all.messages.Shipped, /Le reste à payer: \{remaining\} DH\./);
  assert.match(all.messages.Delivered, /@postry_art/);
  // edited in the sheet
  env.sheets.Messages.rows[3][1] = 'Merci {first name}!';
  assert.equal(admin('staff', 'orders').messages.Delivered, 'Merci {first name}!');

  const r = admin('staff', 'whatsappSent', { id });
  assert.ok(r.order.waSent);
  assert.equal(typeof row(id)[col('WhatsApp sent')].getTime(), 'number');

  // the public catalog shows the advance amount, never the payment details
  const pub = env.get('catalog').settings;
  assert.equal(pub.advance_amount, '80');
  assert.equal(pub.advance_payment_info, undefined);
});
