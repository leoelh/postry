// Bulk actions: archive (owner only, can be undone), restore, delete for good,
// and "advance received" for many orders in one call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';
import { courierCsv } from '../src/lib/admin.js';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
const TOKENS = { 'own.e.r': claims('owner@example.com'), 'sta.f.f': claims('staff@example.com') };
const WHO = { owner: 'own.e.r', staff: 'sta.f.f' };
let n = 0;
const someone = () => ({ name: `Client ${++n}`, phone: `06${String(10000000 + n * 7919).slice(-8)}`, city: 'Rabat', address: 'Agdal', note: '' });

function shop(settings = {}, opts = {}) {
  const env = makeEnv({ ...DEFAULT_SETTINGS, ...settings }, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: TOKENS, ...opts });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  const admin = (who, op, extra = {}) => env.post({ action: 'admin', op, idToken: WHO[who], ...extra });
  const order = () => env.post({ action: 'order', token: Math.random().toString(36), lang: 'fr', customer: someone(), items: [{ type: 'catalog', id: 'atlas', size: 'a3', qty: 1 }] }).id;
  const ids = () => env.sheets.Orders.rows.slice(1).map((r) => r[0]);
  return { env, admin, order, ids };
}

test('archive: owner only; rows move to the Archive tab with who and when', () => {
  const { env, admin, order, ids } = shop();
  const [a, b, c] = [order(), order(), order()];
  admin('owner', 'updateStatuses', { changes: [{ orderId: b, status: 'Cancelled' }] });

  assert.equal(admin('staff', 'archive', { ids: [a] }).error, 'owner-only');
  assert.equal(admin('staff', 'archived').error, 'owner-only');
  assert.equal(admin('staff', 'restore', { ids: [a] }).error, 'owner-only');
  assert.equal(admin('staff', 'purge', { ids: [a] }).error, 'owner-only');
  assert.deepEqual(ids(), [a, b, c], 'nothing moved');
  assert.equal(admin('owner', 'archive', { ids: [] }).error, 'invalid');

  const r = admin('owner', 'archive', { ids: [a, b, 'PST-000000-GONE'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.archived, [a, b]);
  assert.deepEqual(r.missing, ['PST-000000-GONE']);
  assert.deepEqual(ids(), [c]);
  assert.deepEqual(admin('staff', 'orders').orders.map((o) => o.id), [c], 'gone from the list for everyone');

  const head = env.sheets.Archive.rows[0];
  assert.equal(head[0], 'Order ID');
  assert.ok(head.includes('Archived at') && head.includes('Archived by') && head.includes('Status log'));
  const arch = env.sheets.Archive.rows.find((x) => x[0] === b);
  assert.equal(arch[head.indexOf('Status')], 'Cancelled');
  assert.equal(arch[head.indexOf('Archived by')], 'owner@example.com');
  assert.equal(typeof arch[head.indexOf('Archived at')].getTime, 'function');
  assert.match(String(arch[head.indexOf('Phone')]), /^06\d{8}$/, 'the phone keeps its 0');

  const list = admin('owner', 'archived');
  assert.deepEqual(list.orders.map((o) => o.id).sort(), [a, b].sort());
  assert.equal(list.orders.find((o) => o.id === b).status, 'Cancelled');
  assert.ok(list.orders[0].archivedAt);
  assert.equal(list.orders[0].archivedBy, 'owner@example.com');
});

test('restore puts orders back as they were; purge deletes only archived rows', () => {
  const { env, admin, order, ids } = shop();
  const [a, b, c] = [order(), order(), order()];
  const before = env.sheets.Orders.rows.find((x) => x[0] === a).slice();
  admin('owner', 'archive', { ids: [a, b] });

  const r = admin('owner', 'restore', { ids: [a, c] });
  assert.deepEqual(r.restored, [a]);
  assert.deepEqual(r.exists, [c], 'c was never archived: it is in Orders');
  assert.deepEqual(ids().sort(), [a, c].sort());
  const back = env.sheets.Orders.rows.find((x) => x[0] === a);
  assert.deepEqual(back.slice(0, before.length), before, 'every column as it was');
  assert.equal(back.length <= env.sheets.Orders.rows[0].length, true, 'no Archived at/by in Orders');
  assert.deepEqual(admin('owner', 'archived').orders.map((o) => o.id), [b]);

  // purge: never touches Orders, even when asked for an order that is there
  const p = admin('owner', 'purge', { ids: [b, c] });
  assert.deepEqual(p.deleted, [b]);
  assert.deepEqual(p.missing, [c]);
  assert.deepEqual(ids().sort(), [a, c].sort());
  assert.deepEqual(admin('owner', 'archived').orders, []);
  assert.equal(env.sheets.Archive.rows.length, 1, 'header only');
});

test('archive: rows apart and side by side, after the sheet was sorted', () => {
  const { env, admin, order, ids } = shop();
  const list = Array.from({ length: 7 }, order);
  const rows = env.sheets.Orders.rows;
  [rows[1], rows[6]] = [rows[6], rows[1]];
  const pick = [list[0], list[2], list[3], list[6]];
  admin('owner', 'archive', { ids: pick });
  assert.deepEqual(ids().sort(), list.filter((id) => !pick.includes(id)).sort());
  assert.equal(env.sheets.Archive.rows.length, 5);
});

test('archive and restore tell the other admin pages (live), without customer data', () => {
  const { env, admin, order } = shop({}, { props: { GOOGLE_CLIENT_ID: CLIENT, PUSHER_APP_ID: '1', PUSHER_KEY: 'k', PUSHER_SECRET: 's', PUSHER_CLUSTER: 'eu' } });
  const a = order();
  env.sent.pusher.length = 0;
  admin('owner', 'archive', { ids: [a] });
  const ev = env.sent.pusher.find((m) => m.event === 'order.updated');
  assert.ok(ev);
  const data = ev.data;
  assert.deepEqual(data.ids, [a]);
  assert.equal(data.status, 'Archived');
  assert.deepEqual(Object.keys(data).sort(), ['by', 'ids', 'status']);
  env.sent.pusher.length = 0;
  admin('owner', 'restore', { ids: [a] });
  const back = env.sent.pusher.find((m) => m.event === 'order.updated').data;
  assert.deepEqual(back, { ids: [a], status: 'New', by: 'Mohamed' });
});

test('advance received for many orders: one call, already-paid ones left alone', () => {
  const { env, admin, order } = shop({ advance_amount: 80 });
  const [a, b, c] = [order(), order(), order()];
  admin('staff', 'updateStatuses', { changes: [{ orderId: a, status: 'Awaiting advance' }, { orderId: c, status: 'Printing' }] });
  admin('staff', 'advanceReceived', { id: b, amount: 100 });
  const r = admin('staff', 'advanceReceived', { ids: [a, b, c, 'PST-000000-GONE'] });
  assert.equal(r.ok, true);
  const by = Object.fromEntries(r.results.map((x) => [x.orderId, x]));
  assert.equal(by[a].order.status, 'Confirmed');
  assert.equal(by[a].order.advanceAmount, 80);
  assert.equal(by[b].skipped, true);
  assert.equal(by[b].order.advanceAmount, 100, 'kept');
  assert.equal(by[c].order.status, 'Printing', 'never backwards');
  assert.equal(by[c].order.advancePaid, true);
  assert.equal(by['PST-000000-GONE'].ok, false);
  const head = env.sheets.Orders.rows[0];
  const row = (id) => env.sheets.Orders.rows.find((x) => x[0] === id);
  assert.match(row(a)[head.indexOf('Status log')], /Awaiting advance → Confirmed · staff@example\.com$/);
  assert.equal(admin('staff', 'advanceReceived', { ids: [] }).error, 'invalid');
});

test('courier CSV: one row per order, amount to collect after the advance, safe for Excel', () => {
  const csv = courierCsv([
    { id: 'PST-1', name: 'Salma "S" Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', items: '1 × Atlas · A3 · 30 × 40 cm · vertical = 199 MAD\nDelivery: 50 MAD', qty: 1, total: 249, advancePaid: true, advanceAmount: 80, notes: 'Language: French' },
    { id: 'PST-2', name: '=cmd', phone: '+212 6 98 76 54 32', city: 'الدار البيضاء', address: 'Maarif\nétage 2', items: 'Focus · A4 x2', qty: 2, total: 300, advancePaid: false },
  ]);
  assert.ok(csv.startsWith('﻿'), 'BOM: Excel reads Arabic and accents');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], 'Order ID;Name;Phone;City;Address;Items;Qty;To collect (MAD);Advance paid (MAD);Note');
  assert.equal(lines[1], 'PST-1;"Salma ""S"" Bennani";0612345678;Rabat;Agdal, rue 12;1 × Atlas · A3 · 30 × 40 cm · vertical;1;169;80;');
  assert.equal(lines[2], '\'=cmd;0698765432;الدار البيضاء;"Maarif\nétage 2";Focus · A4 x2;2;300;0;'.replace(/^/, 'PST-2;'));
  assert.equal(lines.length, 3);
});
