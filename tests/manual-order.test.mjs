// "New order" in the admin (op addOrder and src/lib/manual-order.js), the
// shop's "store open" switch (live settings rechecked within a minute) and
// auto-send fired from Printing (the order stays in Printing; the print queue
// takes Confirmed orders first; no advance needed when the advance is 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shop } from './support/ameex-shop.mjs';
import { priceCart } from '../src/lib/pricing.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { readLive, LIVE_RECHECK, LIVE_TTL } from '../src/lib/swr.js';
import { inPrintQueue, printQueue } from '../src/lib/admin.js';
import {
  newLine, manualItems, manualPrice, manualErrors, manualBody, parseTotal, searchPosters, MANUAL_STATUSES,
} from '../src/lib/manual-order.js';

const OWNER = 'own.er.tok';
const STAFF = 'sta.ff.tok';
const customer = { name: 'Salma Bennani', phone: '06 12 34 56 78', city: 'Casablanca', address: 'Maarif, rue 12', note: 'Sur WhatsApp' };
const poster = (id = 'atlas', size = 'a4', qty = 1) => ({ ...newLine('catalog'), id, size, qty });

// ---------------------------------------------------------------- the form (pure)

test('form lines become the site\'s items; the price is priceCart\'s', () => {
  const lines = [poster('atlas', 'a4', 2), { ...newLine('catalog') }, { ...newLine('design'), size: 'a3', orient: 'landscape' }, { ...newLine('iris'), eyes: 3, bg: 'white', names: ' Lina & Adam ' }];
  const items = manualItems(lines);
  assert.equal(items.length, 3, 'a poster line with no poster picked is left out');
  assert.deepEqual(items[0], { type: 'catalog', id: 'atlas', size: 'a4', qty: 2 });
  assert.equal(items[1].type, 'design');
  assert.equal(items[1].orient, 'landscape');
  assert.deepEqual([items[2].eyes, items[2].format, items[2].bg, items[2].names], [3, 'family', 'white', 'Lina & Adam']);
  const p = manualPrice(lines, DEFAULT_SETTINGS, '');
  assert.equal(p.shop, priceCart(items, DEFAULT_SETTINGS).total);
  assert.equal(p.total, p.shop);
  assert.equal(p.manual, false);
  // A price agreed on WhatsApp replaces it.
  const set = manualPrice(lines, DEFAULT_SETTINGS, '450,50');
  assert.equal(set.total, 450.5);
  assert.equal(set.manual, true);
  assert.equal(set.shop, p.shop);
  // Quantities stay within the site's limits.
  assert.equal(manualItems([poster('atlas', 'a4', 99)])[0].qty, 20);
  assert.equal(manualItems([poster('atlas', 'a4', 0)])[0].qty, 1);
  assert.equal(manualItems([{ ...newLine('iris'), eyes: 40 }])[0].eyes, 6);
});

test('form checks: customer, items, price', () => {
  assert.deepEqual(manualErrors({ customer, lines: [poster()], total: '', settings: DEFAULT_SETTINGS }), {});
  const e = manualErrors({ customer: { name: 'S', phone: '12345', city: '', address: 'x' }, lines: [], total: 'abc', settings: DEFAULT_SETTINGS });
  assert.deepEqual(Object.keys(e).sort(), ['address', 'city', 'items', 'name', 'phone', 'total']);
  assert.match(manualErrors({ customer, lines: [newLine('catalog')], settings: DEFAULT_SETTINGS }).items, /Pick a poster/);
  const designs = Array.from({ length: 7 }, () => newLine('design'));
  assert.match(manualErrors({ customer, lines: designs, settings: { ...DEFAULT_SETTINGS, max_uploads: 6 } }).items, /At most 6/);
  for (const ok of ['', '249', '249.5', '249,50', ' 1 200 ']) assert.equal(Number.isNaN(parseTotal(ok)), false, ok);
  for (const bad of ['-5', '12.345', 'abc', '1e3', '200000']) assert.equal(Number.isNaN(parseTotal(bad)), true, bad);
  assert.equal(parseTotal(''), null);
});

test('the body sent: phone cleaned, only known statuses and sources, empty price = shop price', () => {
  const b = manualBody({ customer, lines: [poster()], total: '', lang: 'ar', status: 'Shipped', source: 'Telegram', token: 't1' });
  assert.equal(b.customer.phone, '0612345678');
  assert.equal(b.status, 'New', 'only New, No answer, Awaiting advance or Confirmed');
  assert.equal(b.source, 'Other');
  assert.equal(b.lang, 'ar');
  assert.equal(b.total, '');
  assert.deepEqual(MANUAL_STATUSES, ['New', 'No answer', 'Awaiting advance', 'Confirmed']);
  assert.equal(manualBody({ customer, lines: [poster()], total: '199', status: 'Confirmed', source: 'WhatsApp' }).total, 199);
});

test('poster search: by name in any language or by ID, exact ID first', () => {
  const list = [
    { id: 'atlas', name: { en: 'Atlas Dusk', fr: "Crépuscule de l'Atlas", ar: 'غروب الأطلس' }, category: 'Nature', position: 2 },
    { id: 'atlas-2', name: { en: 'Blue Atlas', fr: 'Atlas bleu' }, category: 'Nature', position: 1 },
    { id: 'majorelle', name: { en: 'Majorelle', fr: 'Majorelle' }, category: 'Morocco', position: 3 },
  ];
  assert.deepEqual(searchPosters(list, 'atlas').map((p) => p.id), ['atlas', 'atlas-2']);
  assert.deepEqual(searchPosters(list, 'الأطلس').map((p) => p.id), ['atlas']);
  assert.deepEqual(searchPosters(list, 'blue atlas').map((p) => p.id), ['atlas-2']);
  assert.deepEqual(searchPosters(list, 'morocco').map((p) => p.id), ['majorelle']);
  assert.deepEqual(searchPosters(list, ''), []);
});

// ---------------------------------------------------------------- op addOrder (server)

const add = (s, tok, extra = {}) => s.admin(tok, 'addOrder', {
  customer: { ...customer, phone: '0612345678' }, items: [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 2 }],
  lang: 'fr', status: 'New', source: 'WhatsApp', token: Math.random().toString(36), ...extra,
});

test('addOrder: staff and owner add an order with its status, who and when; same price as the site; no new-order alert', () => {
  const s = shop();
  const mails = s.env.sent.mail.length;
  const r = add(s, STAFF, { status: 'Awaiting advance' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.id, /^PST-\d{6}-[A-Z0-9]{4}$/);
  const row = s.row(r.id);
  assert.equal(row.Status, 'Awaiting advance');
  assert.equal(row['Updated by'], 'staff@example.com');
  assert.match(row['Status log'], /- → Awaiting advance · staff@example.com/);
  assert.equal(Number(row['Total (MAD)']), priceCart([{ type: 'catalog', size: 'a4', qty: 2 }], DEFAULT_SETTINGS).total);
  assert.match(row.Notes, /Added in the admin by staff@example.com/);
  assert.match(row.Notes, /Sur WhatsApp/);
  assert.doesNotMatch(row.Notes, /set by hand/);
  assert.equal(row.Source, 'WhatsApp (added in the admin)');
  assert.equal(row.Phone, '0612345678');
  assert.equal(r.order.id, r.id, 'the order comes back, ready for the board');
  assert.equal(r.order.status, 'Awaiting advance');
  assert.equal(s.env.sent.mail.length, mails, 'the team added it: no "new order" email');
  assert.equal(r.order.profit, undefined, 'staff never get profit');
  // A stranger can't.
  assert.equal(add(s, 'gho.st.tok').ok, false);
});

test('addOrder: a price set by hand is kept and noted with the shop price; a bad price or status is refused or reset', () => {
  const s = shop();
  const r = add(s, OWNER, { total: '199.5' });
  assert.equal(r.ok, true);
  const row = s.row(r.id);
  assert.equal(Number(row['Total (MAD)']), 199.5);
  const shopPrice = priceCart([{ type: 'catalog', size: 'a4', qty: 2 }], DEFAULT_SETTINGS).total;
  assert.ok(row.Notes.includes(`Price set by hand: 199.5 MAD (shop price ${shopPrice} MAD)`), row.Notes);
  assert.equal(add(s, OWNER, { total: '-3' }).error, 'invalid');
  assert.equal(add(s, OWNER, { total: 'abc' }).error, 'invalid');
  const odd = add(s, OWNER, { status: 'Delivered' });
  assert.equal(s.row(odd.id).Status, 'New', 'only the four first stages');
  assert.equal(add(s, OWNER, { items: [{ type: 'catalog', id: 'old', size: 'a4', qty: 1 }] }).error, 'unavailable', 'a poster switched off');
  assert.equal(add(s, OWNER, { customer: { ...customer, phone: '12' } }).error, 'invalid');
});

test('addOrder: works while the store is closed (the site\'s orders are refused)', () => {
  const s = shop();
  s.env.sheets.Settings.rows.find((r) => r[0] === 'store_open')[1] = 'FALSE';
  assert.equal(s.order().error, 'closed');
  assert.equal(add(s, OWNER).ok, true);
});

test('addOrder: Confirmed with auto-send on is marked for Ameex like any move; off, it is not; nothing is sent by the add itself', () => {
  const s = shop();
  const set = (k, v) => { s.env.sheets.Settings.rows.find((r) => r[0] === k)[1] = v; };
  set('ameex_auto_send', 'TRUE');
  const before = s.env.sent.ameex.length;
  const on = add(s, OWNER, { status: 'Confirmed' });
  assert.ok(s.row(on.id)['Auto send'], 'marked: the page sends it after its 10 s Undo, or the 5-minute check does');
  assert.ok(on.order.autoQueued);
  assert.equal(s.env.sent.ameex.length, before);
  const n = add(s, OWNER, { status: 'New' });
  assert.equal(s.row(n.id)['Auto send'], '');
  set('ameex_auto_send', 'FALSE');
  const off = add(s, OWNER, { status: 'Confirmed' });
  assert.equal(s.row(off.id)['Auto send'], '');
});

test('addOrder: own designs and Iris get a Drive folder and an upload key (the site\'s photo upload works for it)', () => {
  const s = shop();
  const r = add(s, OWNER, { items: [{ type: 'design', size: 'a3', qty: 1, orient: 'portrait' }, { type: 'iris', eyes: 2, qty: 1 }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.uploadKey);
  assert.match(s.row(r.id)['Design files'], /drive\.google\.com/);
  const up = s.env.post({ action: 'upload', id: r.id, key: r.uploadKey, name: 'photo-01.jpg', mime: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') });
  assert.equal(up.ok, true, JSON.stringify(up));
});

test('addOrder: the other admin pages are told (ids only), not the page that added it; a double click adds one order', () => {
  const s = shop();
  s.env.sent.pusher.length = 0;
  const token = 'same-token-1';
  const a = add(s, OWNER, { token, socketId: '111.222' });
  const b = add(s, OWNER, { token, socketId: '111.222' });
  assert.equal(a.id, b.id);
  assert.equal(s.env.sheets.Orders.rows.filter((r) => r[0] === a.id).length, 1);
  const ev = s.env.sent.pusher.filter((c) => c.event === 'order.created');
  assert.equal(ev.length, 1);
  assert.deepEqual(Object.keys(ev[0].data).sort(), ['createdAt', 'id']);
  assert.equal(ev[0].body.socket_id, '111.222');
});

// ---------------------------------------------------------------- store open: the site follows within a minute

test('live settings: a saved copy under a minute is used as is; older (under 10 minutes) is shown and checked again', () => {
  const now = Date.now();
  const data = { ok: true, settings: { store_open: true }, products: [{ id: 'a' }] };
  const saved = (age) => JSON.stringify({ at: now - age, data });
  assert.equal(LIVE_RECHECK, 60_000);
  assert.deepEqual(readLive(saved(5_000), now), { data, refresh: false });
  assert.deepEqual(readLive(saved(LIVE_RECHECK + 1), now), { data, refresh: true }, 'the shop may have closed meanwhile');
  assert.deepEqual(readLive(saved(LIVE_TTL), now), { data: null, refresh: true });
});

test('store switch: saved from the admin, the shop\'s catalog says closed at once (cache cleared) and orders are refused', () => {
  const s = shop();
  const first = s.env.get('catalog');
  assert.equal(String(first.settings.store_open).toUpperCase(), 'TRUE');
  const was = s.admin(OWNER, 'settings').rows.find((r) => r.key === 'store_open').value;
  const r = s.admin(OWNER, 'saveSettings', { changes: [{ key: 'store_open', value: false, was }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(s.env.get('catalog').settings.store_open, false);
  assert.equal(s.order().error, 'closed');
  const back = s.admin(OWNER, 'saveSettings', { changes: [{ key: 'store_open', value: true, was: false }] });
  assert.equal(back.ok, true);
  assert.equal(s.env.get('catalog').settings.store_open, true);
  assert.equal(s.order().ok, true);
});

// ---------------------------------------------------------------- auto-send from Printing

test('auto-send at Printing: the parcel is created and the order stays in Printing (never moved back to Courier success)', () => {
  const s = shop();
  const set = (k, v) => { s.env.sheets.Settings.rows.find((r) => r[0] === k)[1] = v; };
  set('ameex_auto_send', 'TRUE');
  set('ameex_auto_stage', 'Printing');
  const o = s.order();
  s.admin(OWNER, 'advanceReceived', { id: o.id });
  const m = s.admin(OWNER, 'updateStatuses', { changes: [{ orderId: o.id, status: 'Printing' }] });
  assert.ok(m.results[0].order.autoQueued, 'Printing is the trigger');
  const r = s.admin(OWNER, 'ameexAuto', { ids: [o.id] });
  assert.equal(r.results[0].ok, true, JSON.stringify(r.results[0]));
  const row = s.row(o.id);
  assert.match(row.Tracking, /^SBX-/);
  assert.equal(row.Status, 'Printing');
  assert.equal(row['Auto send'], '');
  // Sent by hand from Confirmed: Courier success, as before.
  set('ameex_auto_send', 'FALSE');
  const c = s.confirmed();
  assert.equal(s.send(c.id).ok, true);
  assert.equal(s.row(c.id).Status, 'Courier success');
});

test('print queue: with the trigger at Printing, Confirmed orders are printed first; with no advance asked, none needs ticking', () => {
  const o = (id, status, advancePaid = true) => ({ id, status, advancePaid, lines: [{ type: 'catalog', size: 'A4', name: id, qty: 1 }] });
  const ids = (q) => [...new Set(Object.values(q).flat().map((x) => x.order.id))].sort();
  const list = [o('conf', 'Confirmed'), o('cs', 'Courier success'), o('unpaid', 'Confirmed', false), o('pr', 'Printing')];
  assert.deepEqual(ids(printQueue(list, { on: true, stage: 'Confirmed' })), ['cs']);
  assert.deepEqual(ids(printQueue(list, { on: true, stage: 'Printing' })), ['conf', 'cs']);
  assert.deepEqual(ids(printQueue(list, { on: true, stage: 'Printing' }, 0)), ['conf', 'cs', 'unpaid'], 'advance 0 in Settings');
  assert.equal(inPrintQueue(o('u', 'Confirmed', false), { on: false }, 80), false);
  // The zip on the server follows the same rule.
  const s = shop();
  const { ctx } = s.env;
  const cols = { status: 0, advPaid: 1 };
  assert.equal(ctx.inPrintQueue_(['Confirmed', true], cols, { on: true, stage: 'Printing' }, 80), true);
  assert.equal(ctx.inPrintQueue_(['Confirmed', true], cols, { on: true, stage: 'Confirmed' }, 80), false);
  assert.equal(ctx.inPrintQueue_(['Confirmed', false], cols, { on: false, stage: 'Confirmed' }, 0), true);
  assert.equal(ctx.inPrintQueue_(['Confirmed', false], cols, { on: false, stage: 'Confirmed' }, 80), false);
});
