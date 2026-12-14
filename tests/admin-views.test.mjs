// Dashboard and Customers pages: the pure aggregations in src/lib/admin.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardStats, customersFrom, searchCustomers, dateRange } from '../src/lib/admin.js';

const now = new Date(2026, 11, 8, 18, 0);
const at = (d, h = 12) => new Date(2026, 11, d, h).toISOString();
const o = (id, d, status, extra = {}) => ({ id, date: at(d), status, name: 'Salma', phone: '0612345678', city: 'Rabat', total: 200, source: 'instagram | content: reel', lines: [], ...extra });

const orders = [
  o('A', 8, 'New', { lines: [{ type: 'catalog', name: 'Freedom', size: 'A4', qty: 2 }] }),
  o('B', 8, 'Delivered', { lines: [{ type: 'catalog', name: 'Freedom', size: 'A3', qty: 1 }, { type: 'iris', name: 'Iris Duo', size: 'A5', qty: 1 }], city: 'Casablanca', phone: '+212 6 98 76 54 32', name: 'Omar' }),
  o('C', 6, 'Returned', { city: 'Casablanca', source: '' }),
  o('D', 5, 'Cancelled'),
  o('E', 5, 'Confirmed', { lines: [{ type: 'catalog', name: 'Focus', size: 'A4', qty: 1 }] }),
  o('T', 8, 'Delivered', { test: true }),
  o('OLD', 1, 'Delivered'),
];

test('dashboard: counts and rates for a range, test orders left out', () => {
  const s = dashboardStats(orders, dateRange('7d', now), { now });
  assert.equal(s.orders, 5); // A B C D E (OLD is before the range, T is a test)
  assert.equal(s.delivered, 1);
  assert.equal(s.returned, 1);
  assert.equal(s.cancelled, 1);
  assert.equal(s.confirmed, 3); // B (Delivered), C (Returned), E (Confirmed)
  assert.equal(s.confirmRate, 3 / 4); // A is still waiting for the call
  assert.equal(s.deliveryRate, 1 / 2);
  assert.equal(s.revenue, null, 'no money without costs (staff)');
  assert.equal(s.series.length, 7);
  assert.equal(s.unit, 'day');
  assert.deepEqual(s.series.at(-1), { key: '2026-12-08', n: 2 });
  assert.deepEqual(s.series.find((x) => x.key === '2026-12-05'), { key: '2026-12-05', n: 2 });
});

test('dashboard: posters, sizes, cities, sources and statuses', () => {
  const s = dashboardStats(orders, dateRange('7d', now), { now });
  assert.deepEqual(s.posters, [{ key: 'Freedom', n: 3 }, { key: 'Focus', n: 1 }]);
  assert.deepEqual(s.sizes, [{ key: 'A4', n: 3 }, { key: 'A3', n: 1 }, { key: 'A5', n: 1 }]);
  assert.deepEqual(s.cities[0], { key: 'Rabat', n: 3 });
  assert.deepEqual(s.sources, [{ key: 'instagram', n: 4 }, { key: 'direct', n: 1 }]);
  assert.equal(s.status.find((x) => x.key === 'New').n, 1);
  assert.equal(s.status.length, 11);
});

test('dashboard: money for the owner (orders with costs), monthly series for long ranges', () => {
  const owned = orders.map((x) => ({ ...x, cost: 80, profit: x.total - 80 }));
  const s = dashboardStats(owned, dateRange('7d', now), { now });
  assert.equal(s.revenue, 200); // delivered only
  assert.equal(s.profit, 120);
  assert.equal(s.average, 200);
  const all = dashboardStats([...owned, o('Y', 1, 'New', { date: new Date(2026, 0, 3).toISOString() })], [null, null], { now });
  assert.equal(all.unit, 'month');
  assert.equal(all.series[0].key, '2026-01');
  assert.equal(all.series.at(-1).key, '2026-12');
});

test('customers: one per phone number, newest first, spent for the owner only', () => {
  const list = customersFrom(orders);
  const salma = list.find((c) => c.name === 'Salma');
  assert.equal(list.length, 2);
  assert.equal(salma.orders, 5); // A C D E OLD (T is a test)
  assert.deepEqual([...salma.ids].sort(), ['A', 'C', 'D', 'E', 'OLD']);
  assert.equal(salma.ids[0], 'A'); // newest first
  assert.equal(salma.ids.at(-1), 'OLD');
  assert.equal(salma.returned, 1);
  assert.equal(salma.cancelled, 1);
  assert.equal(salma.spent, null);
  const owner = customersFrom(orders.map((x) => ({ ...x, cost: 1 })));
  assert.equal(owner.find((c) => c.name === 'Salma').spent, 200); // OLD delivered
  // the same person written differently
  const same = customersFrom([o('1', 8, 'New', { phone: '06 12 34 56 78' }), o('2', 7, 'New', { phone: '+212612345678' })]);
  assert.equal(same.length, 1);
});

test('customers: search by name, city or phone digits', () => {
  const list = customersFrom(orders);
  assert.equal(searchCustomers(list, 'omar').length, 1);
  assert.equal(searchCustomers(list, 'casa').length, 1);
  assert.equal(searchCustomers(list, '0698').length, 1);
  assert.equal(searchCustomers(list, '').length, 2);
});
