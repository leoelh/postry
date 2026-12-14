// The /admin API in apps-script/Code.gs: Google ID token check, Team roles,
// what staff may and may not receive, status logging, test/duplicate flags.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email, extra = {}) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp(), ...extra });
const TOKENS = {
  'own.er.tok': claims('Owner@Example.com'),
  'sta.ff.tok': claims('staff@example.com'),
  'gho.st.tok': claims('stranger@example.com'),
  'old.st.aff': claims('former@example.com'),
  'oth.er.aud': claims('owner@example.com', { aud: 'someone-else.apps.googleusercontent.com' }),
  'not.veri.fied': claims('owner@example.com', { email_verified: 'false' }),
  'exp.ir.ed': claims('owner@example.com', { exp: String(Math.floor(Date.now() / 1000) - 10) }),
};
const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', note: '' };
const poster = [{ type: 'catalog', id: 'atlas', size: 'a3', qty: 2 }];

/** A shop with the admin set up: owner (from setupAdmin), one staff, one former staff. */
function shop({ costs = true, setup = true } = {}) {
  const settings = costs ? { ...DEFAULT_SETTINGS, cost_a4: 30, cost_a3: 45, cost_iris: 60, cost_shipping: 25 } : DEFAULT_SETTINGS;
  const env = makeEnv(settings, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: TOKENS });
  if (setup) {
    env.ctx.setupAdmin();
    env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true], ['former@example.com', 'Old', 'staff', false]);
  }
  const admin = (idToken, op, extra = {}) => env.post({ action: 'admin', op, idToken, ...extra });
  const order = (c = customer, items = poster, token = Math.random().toString(36)) => env.post({ action: 'order', token, lang: 'en', customer: c, items });
  return { env, admin, order };
}

test('without the script property, the client ID built into Code.gs is the only one accepted', () => {
  const BUILT_IN = '177631437212-7lqqorgr78iphrdbgr3b5j3slkls42o5.apps.googleusercontent.com';
  const env = makeEnv(DEFAULT_SETTINGS, { idTokens: { ...TOKENS, 'liv.e.tok': claims('owner@example.com', { aud: BUILT_IN }) } });
  env.ctx.setupAdmin();
  const admin = (idToken) => env.post({ action: 'admin', op: 'orders', idToken });
  assert.equal(admin('own.er.tok').error, 'auth', 'token for another client ID');
  assert.equal(admin('liv.e.tok').ok, true);
});

test('setupAdmin packs the old one-per-image properties; sharing still happens once', () => {
  const old = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`shared:1Img${String(i).padStart(30, '0')}`, '1']));
  const env = makeEnv(DEFAULT_SETTINGS, { props: { TELEGRAM_TOKEN: 'keep', ...old } });
  env.ctx.setupAdmin();
  const keys = [...env.props.keys()];
  assert.ok(!keys.some((k) => k.startsWith('shared:')), 'old keys removed');
  assert.ok(keys.length < 10, `few properties left (${keys.join(', ')})`);
  assert.equal(env.props.get('TELEGRAM_TOKEN'), 'keep');
  const packed = keys.filter((k) => k.startsWith('sharedImages:')).map((k) => env.props.get(k)).join(' ').split(' ');
  assert.equal(packed.length, 300);
  assert.ok(keys.filter((k) => k.startsWith('sharedImages:')).every((k) => env.props.get(k).length <= 8000));

  // a new image is shared once and remembered in the packed list
  env.get('catalog');
  env.cacheMap.clear();
  env.get('catalog');
  assert.deepEqual(env.shared, ['1AbCdEfGhIjKlMnOpQrStUvWxYz012345']);
  assert.ok([...env.props.values()].some((v) => v.includes('1AbCdEfGhIjKlMnOpQrStUvWxYz012345')));
});

test('sign-in: only verified tokens for our client, from Active team members', () => {
  const { admin } = shop();
  assert.equal(admin(undefined, 'orders').error, 'auth');
  assert.equal(admin('not a jwt', 'orders').error, 'auth');
  assert.equal(admin('unk.no.wn', 'orders').error, 'auth', 'Google rejects it');
  assert.equal(admin('oth.er.aud', 'orders').error, 'auth', 'token made for another app');
  assert.equal(admin('not.veri.fied', 'orders').error, 'auth');
  assert.equal(admin('exp.ir.ed', 'orders').error, 'auth');
  assert.equal(admin('gho.st.tok', 'orders').error, 'forbidden', 'not on the Team tab');
  assert.equal(admin('old.st.aff', 'orders').error, 'forbidden', 'Active unticked');
  const me = admin('own.er.tok', 'orders');
  assert.equal(me.ok, true);
  assert.deepEqual(me.user, { email: 'owner@example.com', name: 'Mohamed', role: 'owner' });
  assert.equal(admin('sta.ff.tok', 'orders').user.role, 'staff');
  assert.equal(admin('own.er.tok', 'nope').error, 'unknown-op');
});

test('a verified token is cached until it expires; deactivating staff works at once', () => {
  const { env, admin } = shop();
  admin('sta.ff.tok', 'orders');
  admin('sta.ff.tok', 'orders');
  assert.equal(env.sent.tokeninfo.filter((t) => t === 'sta.ff.tok').length, 1);
  env.sheets.Team.rows.find((r) => r[0] === 'staff@example.com')[3] = false;
  assert.equal(admin('sta.ff.tok', 'orders').error, 'forbidden');
});

test('setupAdmin: columns, Team tab, cost rows, past orders filled in', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { GOOGLE_CLIENT_ID: CLIENT } });
  env.post({ action: 'order', token: 'before', lang: 'ar', customer, items: poster }); // placed before the admin existed
  env.ctx.setupAdmin();
  env.ctx.setupAdmin(); // safe to run twice
  const head = env.sheets.Orders.rows[0];
  assert.deepEqual(head.slice(9, 13), ['Status', 'Notes', 'Design files', 'Source'], 'existing columns untouched');
  assert.deepEqual(head.slice(13), ['Language', 'Status updated at', 'Updated by', 'Courier', 'Tracking', 'Admin notes', 'Test', 'Status log',
    'Flags', 'Items data', 'Advance paid', 'Advance amount', 'Advance date', 'WhatsApp sent',
    'COD amount', 'Courier status', 'Courier status code', 'Courier color', 'Courier updated at', 'Ameex city id',
    'Auto send', 'Courier failure', 'Call back at', 'Cost snapshot']);
  assert.equal(head.filter((h) => h === 'Status').length, 1, 'no second Status column');
  const old = env.sheets.Orders.rows[1];
  assert.equal(old[13], 'ar', 'language recovered from Notes');
  assert.equal(old[16], 'Ameex');
  assert.deepEqual(env.sheets.Team.rows, [['Email', 'Name', 'Role', 'Active'], ['owner@example.com', 'Mohamed', 'owner', true]]);
  const keys = env.sheets.Settings.rows.map((r) => r[0]);
  for (const k of ['cost_print_a4', 'cost_print_a3', 'cost_print_a5', 'cost_frame_a4', 'cost_frame_a3', 'cost_frame_a5', 'cost_packaging', 'cost_shipping', 'usd_to_mad', 'ameex_auto_send', 'ameex_auto_stage']) assert.equal(keys.filter((x) => x === k).length, 1, k);
  for (const k of ['cost_a4', 'cost_a3', 'cost_iris']) assert.ok(!keys.includes(k), `old ${k} removed`);
  assert.equal(env.sheets.Settings.rows.find((r) => r[0] === 'ameex_auto_send')[1], 'FALSE', 'auto-send starts off: the owner turns it on');
  const statusRule = env.sheets.Orders.validations['2,10'];
  assert.deepEqual([...statusRule.list], ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Courier success', 'Courier failed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled']);
  assert.deepEqual(env.triggers.filter((t) => t.fn === 'ameexAutoSync').map((t) => t.minutes), [5], "auto-send's safety net: every 5 minutes, once");

  // new orders fill Language and Courier themselves
  env.post({ action: 'order', token: 'after', lang: 'en', customer, items: poster });
  const row = env.sheets.Orders.rows[2];
  assert.equal(row[9], 'New');
  assert.equal(row[13], 'en');
  assert.equal(row[16], 'Ameex');
});

test('the order form still works before setupAdmin (no admin columns yet)', () => {
  const { env, order } = shop({ setup: false });
  assert.equal(order().ok, true);
  assert.equal(env.sheets.Orders.rows[1].length, 13);
});

test('staff never receive costs, profit, sums, the sheet link or the Team tab', () => {
  const { admin, order } = shop();
  order();
  const owner = admin('own.er.tok', 'orders');
  assert.equal(owner.costsSet, true);
  // 2 × A3 (print 15 + frame 43) + packaging 10 + shipping 25 (kept from the old cost_shipping), as if delivered
  assert.equal(owner.orders[0].cost, 2 * (15 + 43) + 10 + 25);
  assert.equal(owner.orders[0].profit, 318 + 35 - 151); // 2 × A3 + delivery charged to the customer
  assert.ok(owner.sheetUrl);

  const staff = admin('sta.ff.tok', 'orders');
  assert.equal(staff.orders.length, 1);
  assert.equal(staff.orders[0].total, 353, 'own order total stays: needed to confirm cash on delivery');
  const text = JSON.stringify(staff);
  for (const word of ['cost', 'profit', 'sheetUrl', 'docs.google.com']) assert.ok(!text.includes(word), `staff payload has no ${word}`);
  assert.equal(admin('sta.ff.tok', 'team').error, 'owner-only');
  assert.deepEqual(admin('own.er.tok', 'team').team.map((m) => m.email), ['owner@example.com', 'staff@example.com', 'former@example.com']);
});

test('costs stay out of the public catalog', () => {
  const { env } = shop();
  const c = env.get('catalog');
  assert.ok(!JSON.stringify(c).includes('cost_'));
});

test('status change: one write, logged with who and when; same status twice logs once', () => {
  const { env, admin, order } = shop();
  const { id } = order();
  const up = (tok, extra) => admin(tok, 'update', { id, ...extra });
  const r = up('sta.ff.tok', { status: 'Confirmed' });
  assert.equal(r.ok, true);
  assert.equal(r.order.status, 'Confirmed');
  assert.equal(r.order.statusBy, 'staff@example.com');
  assert.ok(r.order.statusAt);
  assert.ok(!('cost' in r.order), 'staff answer has no cost either');
  up('sta.ff.tok', { status: 'Confirmed' });
  up('own.er.tok', { status: 'Shipped', tracking: '0012345', courier: '' });
  const row = env.sheets.Orders.rows[1];
  assert.equal(row[9], 'Shipped');
  assert.equal(row[15], 'owner@example.com');
  assert.equal(row[17], '0012345');
  assert.equal(row[16], 'Ameex', 'empty courier falls back to Ameex');
  const log = row[20].split('\n');
  assert.equal(log.length, 2);
  assert.match(log[0], /New → Confirmed · staff@example\.com$/);
  assert.match(log[1], /Confirmed → Shipped · owner@example\.com$/);

  assert.equal(up('sta.ff.tok', { status: 'Lost' }).error, 'invalid');
  assert.equal(up('sta.ff.tok', {}).error, 'invalid');
  assert.equal(admin('sta.ff.tok', 'update', { id: 'PST-000000-NONE', status: 'New' }).error, 'not-found');
  assert.equal(admin('gho.st.tok', 'update', { id, status: 'Cancelled' }).error, 'forbidden');
  assert.equal(env.sheets.Orders.rows[1][9], 'Shipped', 'refused calls changed nothing');
});

test('notes and tracking are kept as text, never formulas', () => {
  const { env, admin, order } = shop();
  const { id } = order();
  admin('sta.ff.tok', 'update', { id, adminNotes: '=IMPORTXML("x")\n\n\n\nCalled twice', tracking: '+212' });
  const row = env.sheets.Orders.rows[1];
  assert.equal(row[18], '\'=IMPORTXML("x")\n\nCalled twice');
  assert.equal(row[17], "'+212");
});

test('only the owner marks an order as Test', () => {
  const { env, admin, order } = shop();
  const { id } = order();
  assert.equal(admin('sta.ff.tok', 'update', { id, test: true, status: 'Cancelled' }).error, 'owner-only');
  assert.equal(env.sheets.Orders.rows[1][9], 'New', 'nothing written');
  assert.equal(admin('own.er.tok', 'update', { id, test: true }).order.test, true);
  assert.equal(admin('own.er.tok', 'orders').orders[0].test, true);
  assert.equal(admin('own.er.tok', 'update', { id, test: false }).order.test, false);
});

test('flags: duplicates from the Flags column (setupAdmin re-checks with real dates), "test" in the address; newest first', () => {
  const { env, admin, order } = shop();
  const a = order().id;
  const b = order().id; // same phone
  const c = order({ ...customer, phone: '0700000000', address: 'TEST address, ignore' }).id;
  const d = order({ ...customer, name: 'Other', phone: '0611111111' }).id;
  const e = order({ ...customer, name: 'Another', phone: '0611111111' }).id;
  const rows = env.sheets.Orders.rows;
  const day = 24 * 3600 * 1000;
  const base = Date.parse('2026-12-01T10:00:00Z');
  const at = (id, ms) => { rows.find((r) => r[0] === id)[1] = new Date(ms); };
  at(a, base); at(b, base + 2 * day); at(c, base + 3.5 * day); // c: same name and city as b, but 36 h later
  at(d, base); at(e, base + 8 * day); // same phone but 8 days apart: not a duplicate
  env.ctx.setupAdmin(); // checks every order again

  const list = admin('own.er.tok', 'orders').orders;
  const by = Object.fromEntries(list.map((o) => [o.id, o]));
  assert.deepEqual(by[a].flags, []);
  assert.deepEqual(by[b].flags, [{ type: 'duplicate', refs: [a] }]);
  assert.deepEqual(by[c].flags, [{ type: 'test-like' }]);
  assert.deepEqual(by[d].flags, []);
  assert.deepEqual(by[e].flags, []);
  assert.equal(list[0].id, e, 'newest first');
  assert.equal(list.at(-1).date, new Date(base).toISOString());
  assert.equal(by[a].lang, 'en');
  assert.equal(by[a].courier, 'Ameex');
});

test('a status changed by hand in the sheet is stamped too', () => {
  const { env, order } = shop();
  order();
  const sheet = env.sheets.Orders;
  sheet.rows[1][9] = 'Delivered';
  env.ctx.onEdit({ range: sheet.getRange(2, 10), oldValue: 'New', value: 'Delivered' });
  assert.equal(sheet.rows[1][15], 'someone (in the sheet)');
  assert.match(sheet.rows[1][20], /New → Delivered · someone \(in the sheet\)$/);
  env.ctx.onEdit({ range: sheet.getRange(2, 3), oldValue: 'x' }); // another column: ignored
  assert.equal(sheet.rows[1][20].split('\n').length, 1);
});
