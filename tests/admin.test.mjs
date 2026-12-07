import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  intlPhone, waLink, telLink, message, suggestedMessage, dateRange, matches, filterOrders, countByStatus, ownerTotals,
  headStats, parseItems, itemsShort,
} from '../src/lib/admin.js';

const base = { id: 'PST-261207-A7K2', name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', total: 353, courier: 'Ameex', tracking: '', lang: 'fr', status: 'New', date: '2026-12-07T10:00:00.000Z', flags: [], test: false };

test('phone links use the Moroccan country code', () => {
  assert.equal(intlPhone('0612345678'), '212612345678');
  assert.equal(intlPhone('+212 6 12 34 56 78'), '212612345678');
  assert.equal(telLink('0712345678'), 'tel:+212712345678');
  assert.match(waLink('0612345678', 'Salut & merci'), /^https:\/\/wa\.me\/212612345678\?text=Salut%20%26%20merci$/);
});

test('WhatsApp messages: customer language, French when unknown', () => {
  assert.match(message('confirm', base), /^Bonjour Salma, ici Postry\.\nNous avons bien reçu votre commande PST-261207-A7K2 \(353 MAD/);
  assert.match(message('confirm', base), /Agdal, rue 12, Rabat \?/);
  assert.match(message('confirm', { ...base, lang: '' }), /^Bonjour/);
  assert.match(message('confirm', { ...base, lang: 'en' }), /^Hello Salma, this is Postry/);
  assert.match(message('confirm', { ...base, lang: 'ar' }), /^السلام عليكم Salma/);
  assert.match(message('confirm', { ...base, lang: 'ar' }), /353 درهم/);

  assert.ok(!message('shipped', base).includes('suivi'), 'no tracking line without a number');
  const shipped = message('shipped', { ...base, tracking: 'AMX123', lang: 'en' });
  assert.match(shipped, /on its way with Ameex\.\nTracking number: AMX123\n/);
  assert.match(message('thanks', { ...base, lang: 'ar' }), /^شكرا Salma/);

  assert.equal(suggestedMessage('New'), 'confirm');
  assert.equal(suggestedMessage('No answer'), 'confirm');
  assert.equal(suggestedMessage('Shipped'), 'shipped');
  assert.equal(suggestedMessage('Delivered'), 'thanks');
});

test('search by id, name or phone in any format', () => {
  assert.ok(matches(base, 'a7k2'));
  assert.ok(matches(base, 'bennani'));
  assert.ok(matches(base, '0612 34'));
  assert.ok(matches(base, '+212612345678'));
  assert.ok(matches(base, '612345678'));
  assert.ok(!matches(base, '0699'));
  assert.ok(!matches(base, '34'), 'too short to mean a phone');
});

test('filters and counts: Test orders hidden unless asked; flagged = hinted, not yet marked', () => {
  const orders = [
    base,
    { ...base, id: 'B', status: 'Delivered', city: 'Fès', date: '2026-11-01T10:00:00Z' },
    { ...base, id: 'C', flags: [{ type: 'test-like' }] },
    { ...base, id: 'D', test: true, flags: [{ type: 'test-like' }] },
  ];
  assert.deepEqual(filterOrders(orders).map((o) => o.id), ['PST-261207-A7K2', 'B', 'C']);
  assert.deepEqual(filterOrders(orders, { status: 'test' }).map((o) => o.id), ['D']);
  assert.deepEqual(filterOrders(orders, { status: 'flagged' }).map((o) => o.id), ['C']);
  assert.deepEqual(filterOrders(orders, { status: 'Delivered' }).map((o) => o.id), ['B']);
  assert.deepEqual(filterOrders(orders, { city: 'Fès' }).map((o) => o.id), ['B']);
  const now = new Date('2026-12-07T15:00:00');
  assert.deepEqual(filterOrders(orders, { range: dateRange('7d', now) }).map((o) => o.id), ['PST-261207-A7K2', 'C']);
  assert.deepEqual(filterOrders(orders, { range: dateRange('custom', now, { from: '2026-11-01', to: '2026-11-01' }) }).map((o) => o.id), ['B']);
  const c = countByStatus(orders);
  assert.equal(c.all, 3);
  assert.equal(c.New, 2);
  assert.equal(c.toconfirm, 2);
  assert.equal(c.Delivered, 1);
  assert.equal(c.flagged, 1);
  assert.equal(c.test, 1);
  assert.deepEqual(filterOrders(orders, { status: 'toconfirm' }).map((o) => o.id), ['PST-261207-A7K2', 'C']);
  assert.deepEqual(filterOrders(orders, { hideTests: false }).map((o) => o.id), ['PST-261207-A7K2', 'B', 'C', 'D']);
  assert.equal(countByStatus(orders, { hideTests: false }).New, 3);
});

test('header tiles: to confirm, today, in delivery, delivered this week; money only for owners', () => {
  const now = new Date('2026-12-09T15:00:00'); // a Wednesday
  const orders = [
    { ...base, status: 'New', date: '2026-12-09T09:00:00', total: 100, cost: 40, profit: 60 },
    { ...base, status: 'No answer', date: '2026-12-08T09:00:00', total: 200, cost: 40, profit: 160 },
    { ...base, status: 'Shipped', date: '2026-12-05T09:00:00', total: 300, cost: 40, profit: 260 },
    { ...base, status: 'Delivered', date: '2026-12-01T09:00:00', statusAt: '2026-12-08T10:00:00', total: 400, cost: 100, profit: 300 },
    { ...base, status: 'Delivered', date: '2026-12-01T09:00:00', statusAt: '2026-12-06T10:00:00', total: 999, cost: 1, profit: 998 }, // last week
    { ...base, status: 'New', date: '2026-12-09T10:00:00', total: 500, test: true, cost: 1, profit: 499 },
  ];
  assert.deepEqual(headStats(orders, now), {
    toConfirm: 2, today: 1, todayValue: 100, inDelivery: 1, inDeliveryValue: 300,
    deliveredWeek: 1, deliveredWeekValue: 400, deliveredWeekProfit: 300,
  });
  const staff = headStats(orders.map(({ cost, profit, ...o }) => o), now);
  assert.equal(staff.toConfirm, 2);
  assert.equal(staff.todayValue, null);
  assert.equal(staff.deliveredWeekValue, null);
});

test('items: parsed for thumbnails and shortened for the table', () => {
  const text = '1 × Majorelle · A3 = 149 MAD\n2 × Custom design · A4 · landscape = 198 MAD\n1 × Iris Duo · 2 eyes · black background · merged = 269 MAD\n1 × Toi contre toi · A4 = 99 MAD\nDiscount: -20 MAD\nDelivery: free';
  const { lines, extras } = parseItems(text);
  assert.deepEqual(lines.map((l) => [l.qty, l.kind, l.name, l.size, l.total]), [
    [1, 'catalog', 'Majorelle', 'A3', 149], [2, 'design', 'Custom design', 'A4', 198], [1, 'iris', 'Iris Duo', '', 269], [1, 'catalog', 'Toi contre toi', 'A4', 99],
  ]);
  assert.deepEqual(extras, ['Discount: -20 MAD', 'Delivery: free']);
  assert.equal(itemsShort(text), '1 × A3, 3 × A4, 1 × Iris Duo');
  assert.equal(itemsShort(''), '');
});

test('owner totals: delivered revenue, in progress, profit after returns; Test left out', () => {
  const t = ownerTotals([
    { ...base, status: 'Delivered', total: 353, cost: 115, profit: 238 },
    { ...base, status: 'Delivered', total: 500, cost: 100, profit: 400, test: true },
    { ...base, status: 'Shipped', total: 200, cost: 80, profit: 120 },
    { ...base, status: 'Returned', total: 174, cost: 70, profit: 104 },
    { ...base, status: 'Cancelled', total: 999, cost: 1, profit: 998 },
  ]);
  assert.deepEqual(t, { delivered: 353, deliveredCount: 1, inProgress: 200, inProgressCount: 1, profit: 238 - 70, hasCosts: true });
  assert.equal(ownerTotals([base]).hasCosts, false, 'staff orders carry no costs');
});
