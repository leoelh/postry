// Dashboard: the 3-poster push, measured (share of orders with 3+ posters,
// posters per order, over time). Pure functions in src/lib/admin.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardStats, basketStats, postersIn, dateRange } from '../src/lib/admin.js';

const now = new Date(2026, 11, 28, 18, 0);
const at = (y, m, d) => new Date(y, m, d, 12).toISOString();
const cat = (qty, size = 'A4') => ({ type: 'catalog', name: 'Freedom', size, qty });
const o = (id, date, status, lines, extra = {}) => ({ id, date, status, total: 297, lines, ...extra });

test('posters in an order: catalogue and own designs by quantity, Iris left out', () => {
  assert.equal(postersIn({ lines: [cat(2), { type: 'design', qty: 1, size: 'A3' }, { type: 'iris', qty: 1 }] }), 3);
  assert.equal(postersIn({ lines: [{ type: 'iris', qty: 2 }] }), 0);
  assert.equal(postersIn({ lines: [{ type: 'catalog' }] }), 1, 'a line without qty is one poster');
  assert.equal(postersIn({}), 0);
});

test('share of orders with 3+ posters and the average: cancelled, test and Iris-only orders left out', () => {
  const orders = [
    o('A', at(2026, 11, 27), 'Delivered', [cat(3)]),
    o('B', at(2026, 11, 27), 'New', [cat(1)]),
    o('C', at(2026, 11, 26), 'Confirmed', [cat(1), cat(1, 'A3')]),
    o('D', at(2026, 11, 26), 'Returned', [cat(2), { type: 'design', qty: 2, size: 'A4' }]),
    o('X', at(2026, 11, 26), 'Cancelled', [cat(5)]),
    o('T', at(2026, 11, 26), 'Delivered', [cat(6)], { test: true }),
    o('I', at(2026, 11, 25), 'Delivered', [{ type: 'iris', qty: 1 }]),
  ];
  const b = dashboardStats(orders, dateRange('7d', now), { now }).basket;
  assert.equal(b.orders, 4); // A B C D
  assert.equal(b.pack3, 2); // A (3) and D (4)
  assert.equal(b.share, 0.5);
  assert.equal(b.avg, 2.5); // (3 + 1 + 2 + 4) / 4
  assert.equal(b.unit, 'day');
});

test('posters per order over time: per week for a month, per month past 4 months', () => {
  const orders = [
    o('W1a', at(2026, 11, 1), 'Delivered', [cat(1)]),   // Tue 1 Dec: week of Mon 30 Nov
    o('W1b', at(2026, 11, 6), 'Delivered', [cat(3)]),   // Sun 6 Dec: same week
    o('W2', at(2026, 11, 7), 'Delivered', [cat(4)]),    // Mon 7 Dec: next week
  ];
  const b = basketStats(orders, { first: new Date(2026, 10, 29), last: new Date(2026, 11, 28), now });
  assert.equal(b.unit, 'week');
  const w1 = b.series.find((x) => x.key === '2026-11-30');
  assert.deepEqual(w1, { key: '2026-11-30', orders: 2, pack3: 1, share: 0.5, avg: 2 });
  assert.deepEqual(b.series.find((x) => x.key === '2026-12-07'), { key: '2026-12-07', orders: 1, pack3: 1, share: 1, avg: 4 });
  const empty = b.series.find((x) => x.key === '2026-12-14');
  assert.deepEqual(empty, { key: '2026-12-14', orders: 0, pack3: 0, share: null, avg: null }, 'a week without orders is there, empty');
  assert.ok(b.series.every((x, i, a) => i === 0 || x.key > a[i - 1].key), 'weeks in order, no repeats');

  const year = basketStats(orders, { first: new Date(2026, 0, 1), last: new Date(2026, 11, 28), now });
  assert.equal(year.unit, 'month');
  assert.equal(year.series.length, 12);
  assert.deepEqual(year.series.at(-1), { key: '2026-12', orders: 3, pack3: 2, share: 2 / 3, avg: 2.67 });
});

test('no orders with posters: nothing to divide, no NaN', () => {
  const b = basketStats([], { first: new Date(2026, 11, 22), last: new Date(2026, 11, 28), now });
  assert.equal(b.orders, 0);
  assert.equal(b.share, null);
  assert.equal(b.avg, null);
  assert.ok(b.series.length >= 7 && b.series.every((x) => x.orders === 0));
});
