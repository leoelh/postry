// The Profit page (op profit, owner only): revenue and order costs by the
// counting rules, costs frozen when an order is Delivered / Returned, and
// expenses counted day by day from their rules (never copied into rows).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminShop, todayKey, addDays } from './support/admin-shop.mjs';

const A4 = (qty = 1) => ({ type: 'catalog', id: 'majorelle', size: 'a4', qty });
const A3 = (qty = 1) => ({ type: 'catalog', id: 'atlas', size: 'a3', qty });
const IRIS_DUO = { type: 'iris', qty: 1, eyes: 2, format: 'duo', bg: 'black', layout: 'merge' };

function deliver(shop, id, status = 'Delivered') {
  const r = shop.owner('update', { id, status });
  assert.equal(r.ok, true, r.error);
  return r.order;
}

const week = () => ({ from: addDays(todayKey(), -6), to: todayKey() });
const profitOf = (shop, extra = {}) => {
  const r = shop.owner('profit', { ...week(), ...extra });
  assert.equal(r.ok, true, r.error);
  return r;
};
const row = (r, id) => r.orders.find((o) => o.id === id);

test('profit: 1 A4 delivered, no advance', () => {
  const shop = adminShop();
  const id = shop.order([A4()]);
  deliver(shop, id);
  const o = row(profitOf(shop), id);
  // 139 + 35 delivery; print 8 + frame 30 + packaging 10 + Ameex 35
  assert.equal(o.revenue, 174);
  assert.deepEqual(o.parts, { print: 8, frame: 30, packaging: 10, shipping: 35 });
  assert.equal(o.cost, 83);
  assert.equal(o.profit, 91);
});

test('profit: 3 A4 (free delivery)', () => {
  const shop = adminShop();
  const id = shop.order([A4(3)]);
  deliver(shop, id);
  const o = row(profitOf(shop), id);
  assert.equal(o.revenue, 297); // 3 × 99, delivery free from 3
  assert.equal(o.cost, 3 * (8 + 30) + 10 + 35);
  assert.equal(o.profit, 297 - 159);
});

test('profit: 2 A4 + 1 A3', () => {
  const shop = adminShop();
  const id = shop.order([A4(2), A3()]);
  deliver(shop, id);
  const o = row(profitOf(shop), id);
  assert.equal(o.revenue, 2 * 99 + 149); // the 3+ tier for both sizes, delivery free
  assert.deepEqual(o.parts, { print: 2 * 8 + 15, frame: 2 * 30 + 43, packaging: 10, shipping: 35 });
  assert.equal(o.profit, 347 - 179);
});

test('profit: Iris duo uses the A5 costs', () => {
  const shop = adminShop();
  const id = shop.order([IRIS_DUO]);
  deliver(shop, id);
  const o = row(profitOf(shop), id);
  assert.equal(o.revenue, 269); // Iris: free delivery
  assert.deepEqual(o.parts, { print: 8, frame: 18, packaging: 10, shipping: 35 });
  assert.equal(o.profit, 269 - 71);
});

test('profit: returned with an 80 DH advance keeps the advance, pays no shipping; frame reused removes the frame', () => {
  const shop = adminShop();
  const id = shop.order([A4()]);
  assert.equal(shop.owner('advanceReceived', { id, amount: 80 }).ok, true);
  deliver(shop, id, 'Returned');
  let o = row(profitOf(shop), id);
  assert.equal(o.revenue, 80);
  assert.deepEqual(o.parts, { print: 8, frame: 30, packaging: 10, shipping: 0 });
  assert.equal(o.profit, 80 - 48);
  assert.equal(shop.staff('frameReused', { id, on: true }).error, 'owner-only');
  const r = shop.owner('frameReused', { id, on: true });
  assert.equal(r.order.money.frameReused, true);
  o = row(profitOf(shop), id);
  assert.equal(o.parts.frame, 0);
  assert.equal(o.profit, 80 - 18);
});

test('profit: a Test order and a Cancelled order count for nothing', () => {
  const shop = adminShop();
  const real = shop.order([A4()]);
  const t = shop.order([A4(3)]);
  shop.owner('update', { id: t, test: true });
  deliver(shop, real);
  deliver(shop, t);
  const c = shop.order([A3()]);
  deliver(shop, c, 'Cancelled');
  const r = profitOf(shop);
  assert.deepEqual(r.orders.map((o) => o.id), [real]);
  assert.equal(r.totals.revenue, 174);
  assert.equal(r.totals.delivered, 1);
});

test('the cost snapshot is frozen: a later Settings change leaves past orders alone, until recalculated', () => {
  const shop = adminShop();
  const id = shop.order([A4()]);
  const delivered = deliver(shop, id);
  assert.equal(delivered.money.frozen, true);
  const snap = JSON.parse(shop.env.sheets.Orders.rows[1][shop.env.sheets.Orders.rows[0].indexOf('Cost snapshot')]);
  assert.equal(snap.frame, 30);
  assert.equal(shop.owner('saveSettings', { changes: [{ key: 'cost_frame_a4', value: 55 }] }).ok, true);
  assert.equal(row(profitOf(shop), id).parts.frame, 30, 'past result unchanged');
  // an order still on its way uses today's costs
  const later = shop.order([A4()]);
  assert.equal(shop.owner('orders').orders.find((o) => o.id === later).money.parts.frame, 55);
  // recalculating on purpose (owner only)
  assert.equal(shop.staff('recalcCost', { id }).error, 'owner-only');
  assert.equal(shop.owner('recalcCost', { id }).order.money.parts.frame, 55);
  assert.equal(row(profitOf(shop), id).parts.frame, 55);
});

test('the snapshot is also taken when Ameex or the bulk status change delivers, and for old orders on the first Profit page', () => {
  const shop = adminShop();
  const a = shop.order([A4()]);
  const b = shop.order([A3()]);
  assert.equal(shop.owner('updateStatuses', { changes: [{ orderId: a, status: 'Delivered' }] }).ok, true);
  const col = shop.env.sheets.Orders.rows[0].indexOf('Cost snapshot');
  assert.ok(shop.env.sheets.Orders.rows.find((r) => r[0] === a)[col]);
  // typed in the sheet with no snapshot: frozen when the Profit page is first opened
  const rb = shop.env.sheets.Orders.rows.find((r) => r[0] === b);
  rb[9] = 'Delivered';
  assert.equal(rb[col] || '', '');
  profitOf(shop);
  assert.ok(JSON.parse(rb[col]).frame === 43);
});

test('missing costs are flagged, never counted as 0', () => {
  const shop = adminShop();
  const id = shop.order([A3()]);
  deliver(shop, id);
  // the snapshot was taken with every cost set; a new order after a cost row is emptied in the sheet
  shop.env.sheets.Settings.rows.find((r) => r[0] === 'cost_frame_a3')[1] = '';
  const later = shop.order([A3()]);
  const o = shop.owner('orders').orders.find((x) => x.id === later);
  assert.deepEqual(o.money.missing, ['cost_frame_a3']);
  assert.equal(o.profit, null);
  const r = profitOf(shop);
  assert.deepEqual(r.missingKeys, ['cost_frame_a3']);
});

test('staff can never open the Profit page, nor receive any cost or profit', () => {
  const shop = adminShop();
  const id = shop.order([A4()]);
  deliver(shop, id);
  for (const op of ['profit', 'expenses', 'expenseSave', 'expenseChange', 'expenseOverride', 'expenseActive', 'settings', 'saveSettings', 'settingsLog']) {
    assert.equal(shop.staff(op, { ...week(), changes: [{ key: 'delivery_fee', value: 1 }], expense: {} }).error, 'owner-only', op);
  }
  const text = JSON.stringify(shop.staff('orders'));
  for (const word of ['cost', 'profit', 'money', 'frozen']) assert.ok(!text.includes(word), word);
});

test('totals: revenue, costs, ads and other expenses, ROAS, break-even and the 40% line', () => {
  const shop = adminShop();
  const a = shop.order([A4()]);
  const b = shop.order([A4(3)]);
  const c = shop.order([A4()]);
  deliver(shop, a);
  deliver(shop, b);
  shop.owner('advanceReceived', { id: c, amount: 80 });
  deliver(shop, c, 'Returned');
  const today = todayKey();
  assert.equal(shop.owner('expenseSave', { expense: { name: 'Meta ads', category: 'Ads', amount: 3, currency: 'USD', repeat: { kind: 'daily' }, start: addDays(today, -6), platform: 'Meta' } }).ok, true);
  assert.equal(shop.owner('expenseSave', { expense: { name: 'Canva', category: 'Software & subscriptions', amount: 120, currency: 'MAD', repeat: { kind: 'once' }, start: today } }).ok, true);
  const r = profitOf(shop, { compare: true });
  const t = r.totals;
  assert.equal(t.revenue, 174 + 297 + 80);
  assert.equal(t.orderCosts, 83 + 159 + 48);
  assert.equal(t.ads, 7 * 3 * 10);
  assert.equal(t.other, 120);
  assert.equal(t.profit, 551 - 290 - 210 - 120);
  assert.equal(t.delivered, 2);
  assert.equal(t.returned, 1);
  assert.equal(t.deliveryRate, Math.round((2 / 3) * 10000) / 10000);
  assert.equal(t.roas, Math.round((551 / 210) * 100) / 100);
  assert.equal(t.costPerDelivered, 105);
  assert.equal(t.breakEven, Math.round(((551 - 290) / 2) * 100) / 100);
  assert.equal(t.aov, (174 + 297) / 2);
  assert.ok(r.previous && r.previous.revenue === 0, 'the week before: nothing');
  // waterfall: revenue down to profit
  assert.equal(r.waterfall.reduce((n, x) => n + (x.total ? 0 : x.value), 0), t.profit);
  // ads matched to the Meta source; the orders came "direct"
  const meta = r.sources.find((x) => x.source === 'Meta' && !x.campaign);
  assert.equal(meta.ads, 210);
  // the 40% line: 0.6 × average revenue − average order cost − other expenses per delivered order
  assert.equal(r.lines.adsPerOrder, Math.round((0.6 * (551 / 2) - 290 / 2 - 60) * 100) / 100);
  assert.equal(r.pipeline.n, 0);
  // one series point per day, adding up to the totals
  assert.equal(r.series.length, 7);
  assert.equal(Math.round(r.series.reduce((n, x) => n + x.profit, 0) * 100) / 100, t.profit);
});

test('pipeline (apart, not in profit), orders flow and best sellers', () => {
  const shop = adminShop();
  const a = shop.order([A4(2), A3()]);
  const b = shop.order([A4()]);
  const c = shop.order([A3()]);
  deliver(shop, a);
  shop.owner('update', { id: b, status: 'Shipped' });
  shop.owner('update', { id: c, status: 'Confirmed' });
  shop.owner('update', { id: c, status: 'Cancelled' });
  const r = profitOf(shop);
  assert.equal(r.pipeline.n, 1);
  assert.equal(r.pipeline.byStatus.find((x) => x.status === 'Shipped').n, 1);
  assert.equal(r.totals.revenue, 347, 'pipeline never in revenue');
  assert.deepEqual(r.flow.map((x) => [x.key, x.n]), [['New', 3], ['Confirmed', 3], ['Shipped', 2], ['Delivered', 1], ['Returned', 0]]);
  const names = r.best.posters.map((x) => x.name);
  assert.ok(names.includes('Majorelle') && names.includes('Atlas Dusk'));
  const sum = r.best.posters.reduce((n, x) => n + x.profit, 0);
  assert.ok(Math.abs(sum - r.orders[0].profit) < 0.05, 'lines add up to the order');
});

// ---------------------------------------------------------------- expenses, day by day

const plain = (x) => JSON.parse(JSON.stringify(x)); // values from the sandbox's realm
const ruleOf = (shop, e) => shop.env.ctx.parseRepeat_(e.repeat, e.start);
function days(shop, rules, from, to, usd = 10) {
  const list = rules.map((e, i) => ({ id: e.id || `EXP-${i + 1}`, name: e.name || 'x', category: e.category || 'Other', amount: e.amount, currency: e.currency || 'MAD', repeat: ruleOf(shop, e), start: e.start, end: e.end || '', platform: '', note: '', active: e.active !== false }));
  return plain(shop.env.ctx.expenseDays_(list, from, to, usd));
}

test('expenses: daily, weekly, monthly on day 31 in a 30-day month, yearly', () => {
  const shop = adminShop();
  const d = days(shop, [{ amount: 3, currency: 'USD', repeat: 'Daily', start: '2026-12-01' }], '2026-11-25', '2026-12-10');
  assert.equal(d.length, 10, 'from its start only');
  assert.equal(d.reduce((n, x) => n + x.mad, 0), 300, '$3 a day at 10 DH');
  const w = days(shop, [{ amount: 50, repeat: 'Weekly on Monday', start: '2026-12-01' }], '2026-12-01', '2026-12-31');
  assert.deepEqual(w.map((x) => x.day), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  const m = days(shop, [{ amount: 1000, repeat: 'Monthly on day 31', start: '2026-01-31' }], '2026-11-01', '2026-12-31');
  assert.deepEqual(m.map((x) => x.day), ['2026-11-30', '2026-12-31'], 'day 31 = the last day of a 30-day month');
  const f = days(shop, [{ amount: 1000, repeat: 'Monthly on day 31', start: '2026-01-31' }], '2027-02-01', '2027-02-28');
  assert.deepEqual(f.map((x) => x.day), ['2027-02-28']);
  const y = days(shop, [{ amount: 120, repeat: 'Yearly on 10 March', start: '2026-03-10' }], '2026-01-01', '2027-12-31');
  assert.deepEqual(y.map((x) => x.day), ['2026-03-10', '2027-03-10']);
});

test('expenses: an end date stops it; an inactive rule counts for nothing', () => {
  const shop = adminShop();
  const d = days(shop, [{ amount: 10, repeat: 'Daily', start: '2026-12-01', end: '2026-12-05' }, { amount: 99, repeat: 'Daily', start: '2026-12-01', active: false }], '2026-12-01', '2026-12-31');
  assert.equal(d.length, 5);
  assert.equal(d.at(-1).day, '2026-12-05');
});

test('expenses: "change from a date" keeps the past days; a one-day override replaces that day only; USD converts', () => {
  const shop = adminShop();
  const save = shop.owner('expenseSave', { expense: { name: 'Meta ads', category: 'Ads', amount: 3, currency: 'USD', repeat: { kind: 'daily' }, start: '2026-12-01', platform: 'Meta / ramadan' } });
  assert.equal(save.id, 'EXP-1');
  const ch = shop.owner('expenseChange', { id: 'EXP-1', from: '2026-12-11', amount: 4 });
  assert.equal(ch.ok, true);
  assert.equal(shop.owner('expenseOverride', { id: 'EXP-1', day: '2026-12-12', amount: 5 }).ok, true);
  const list = shop.owner('expenses').rules;
  assert.deepEqual(list.map((x) => [x.id, x.amount, x.start, x.end, x.repeatText]), [
    ['EXP-1', 3, '2026-12-01', '2026-12-10', 'Daily'],
    ['EXP-2', 4, '2026-12-11', '', 'Daily'],
    ['EXP-3', 5, '2026-12-12', '2026-12-12', 'Override of EXP-2'], // the rule in effect that day
  ]);
  const rules = shop.env.ctx.readExpenses_();
  const d = shop.env.ctx.expenseDays_(rules, '2026-12-01', '2026-12-15', 10);
  const by = Object.fromEntries(d.map((x) => [x.day, x.mad]));
  assert.equal(by['2026-12-10'], 30, 'past day keeps $3');
  assert.equal(by['2026-12-11'], 40, 'new amount from the change');
  assert.equal(by['2026-12-12'], 50, 'the override, once');
  assert.equal(d.filter((x) => x.day === '2026-12-12').length, 1);
  assert.equal(by['2026-12-13'], 40);
  assert.equal(d.length, 15);
  // the sheet keeps readable rows
  const sheet = shop.env.sheets.Expenses.rows;
  assert.deepEqual(sheet[0], ['Id', 'Name', 'Category', 'Amount', 'Currency', 'Repeat', 'Start date', 'End date', 'Platform/Campaign', 'Note', 'Active']);
  assert.equal(sheet[1][5], 'Daily');
});

test('expenses: refused when not valid; upcoming 30 days listed with their total', () => {
  const shop = adminShop();
  const bad = (e) => shop.owner('expenseSave', { expense: { name: 'x', category: 'Ads', amount: 1, currency: 'MAD', repeat: { kind: 'once' }, start: todayKey(), ...e } }).error;
  assert.equal(bad({ amount: -5 }), 'invalid');
  assert.equal(bad({ amount: 'abc' }), 'invalid');
  assert.equal(bad({ start: '2026-02-30' }), 'invalid');
  assert.equal(bad({ end: '2000-01-01' }), 'invalid');
  assert.equal(bad({ currency: 'EUR' }), 'invalid');
  // Due in 3 days, whatever the date: on 1 January the next 30 days have no "1st of the month".
  const day = Number(addDays(todayKey(), 3).slice(8));
  shop.owner('expenseSave', { expense: { name: 'Rent', category: 'Rent', amount: 1500, currency: 'MAD', repeat: { kind: 'monthly', day }, start: '2026-01-01' } });
  const r = shop.owner('expenses');
  assert.ok(r.upcoming.list.length >= 1 && r.upcoming.list.every((x) => x.day > todayKey()));
  assert.equal(r.upcoming.total, r.upcoming.list.length * 1500);
  assert.ok(r.categories.includes('Packaging & supplies'));
});
