// The pure live-update helpers in src/lib/admin.js: merging a fresh order list
// into the one on screen, applying order.updated, the new-order toast text and
// the unread count in the tab title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeOrders, applyLiveStatus, newOrdersText, piecesText, titleWithCount } from '../src/lib/admin.js';

const o = (id, date, extra = {}) => ({ id, date, status: 'New', name: 'X', city: 'Rabat', total: 100, ...extra });

test('mergeOrders: first load adds nothing; new orders are reported, newest first', () => {
  const first = mergeOrders(null, [o('A', '2026-12-08T09:00:00Z'), o('B', '2026-12-08T08:00:00Z')]);
  assert.deepEqual(first.orders.map((x) => x.id), ['A', 'B']);
  assert.deepEqual([first.added, first.updated, first.removed], [[], [], []]);
  assert.equal(first.orders[0]._saved, 'New');

  const next = mergeOrders(first.orders, [o('A', '2026-12-08T09:00:00Z'), o('C', '2026-12-08T10:00:00Z'), o('B', '2026-12-08T08:00:00Z'), o('D', '2026-12-08T09:30:00Z')]);
  assert.deepEqual(next.orders.map((x) => x.id), ['C', 'D', 'A', 'B']);
  assert.deepEqual(next.added, ['C', 'D']);
  assert.deepEqual(next.updated, []);
});

test('mergeOrders: no duplicates, whatever the server or the page sends twice', () => {
  const cur = mergeOrders(null, [o('A', '2026-12-08T09:00:00Z')]).orders;
  const r = mergeOrders(cur, [o('B', '2026-12-08T10:00:00Z'), o('A', '2026-12-08T09:00:00Z'), o('B', '2026-12-08T10:00:00Z', { name: 'dup' }), o('A', '2026-12-08T09:00:00Z')]);
  assert.deepEqual(r.orders.map((x) => x.id), ['B', 'A']);
  assert.equal(r.orders[0].name, 'X', 'the first one sent wins');
  assert.deepEqual(r.added, ['B']);
  // the same event twice (socket + polling) changes nothing the second time
  const again = mergeOrders(r.orders, [o('B', '2026-12-08T10:00:00Z'), o('A', '2026-12-08T09:00:00Z')]);
  assert.deepEqual([again.added, again.updated, again.removed], [[], [], []]);
  assert.equal(again.orders.length, 2);
});

test('mergeOrders: a status change waiting to be saved wins; _saved holds the sheet', () => {
  const cur = mergeOrders(null, [o('A', '2026-12-08T09:00:00Z'), o('B', '2026-12-08T08:00:00Z')]).orders;
  cur[0].status = 'Confirmed'; // changed on this page, in the save queue
  const pending = new Map([['A', 'Confirmed']]);
  const r = mergeOrders(cur, [o('A', '2026-12-08T09:00:00Z'), o('B', '2026-12-08T08:00:00Z', { status: 'Shipped' })], { pending });
  const [a, b] = r.orders;
  assert.equal(a.status, 'Confirmed');
  assert.equal(a._saved, 'New');
  assert.equal(b.status, 'Shipped');
  assert.deepEqual(r.updated, ['B'], 'A is not "updated": the sheet did not change');
  // plain objects work too
  const r2 = mergeOrders(r.orders, [o('A', '2026-12-08T09:00:00Z', { status: 'No answer' }), o('B', '2026-12-08T08:00:00Z', { status: 'Shipped' })], { pending: { A: 'Confirmed' } });
  assert.equal(r2.orders[0].status, 'Confirmed');
  assert.equal(r2.orders[0]._saved, 'No answer');
  assert.deepEqual(r2.updated, ['A']);
});

test('mergeOrders: orders on screen keep their object; fields gone from the server go', () => {
  const cur = mergeOrders(null, [o('A', '2026-12-08T09:00:00Z', { tracking: 'X1', cost: 50 })]).orders;
  const held = cur[0];
  const r = mergeOrders(cur, [o('A', '2026-12-08T09:00:00Z', { tracking: 'X2' })]);
  assert.equal(r.orders[0], held, 'same object');
  assert.equal(held.tracking, 'X2');
  assert.ok(!('cost' in held));
  assert.deepEqual(r.updated, ['A']);
});

test('mergeOrders: orders gone from the sheet are reported as removed', () => {
  const cur = mergeOrders(null, [o('A', '2026-12-08T09:00:00Z'), o('B', '2026-12-08T08:00:00Z')]).orders;
  const r = mergeOrders(cur, [o('B', '2026-12-08T08:00:00Z')]);
  assert.deepEqual(r.orders.map((x) => x.id), ['B']);
  assert.deepEqual(r.removed, ['A']);
});

test('mergeOrders: orders without a date go last, in the order the server sent them', () => {
  const r = mergeOrders([], [o('X', ''), o('A', '2026-12-08T09:00:00Z'), o('Y', 'not a date')]);
  assert.deepEqual(r.orders.map((x) => x.id), ['A', 'X', 'Y']);
  assert.deepEqual(r.added, ['A', 'X', 'Y']);
});

test('applyLiveStatus: updates in place, skips our own pending change and unknown statuses', () => {
  const orders = [o('A', ''), o('B', ''), o('C', '', { status: 'Printing' })];
  orders.forEach((x) => (x._saved = x.status));
  assert.deepEqual(applyLiveStatus(orders, { ids: ['A', 'B', 'C', 'Z'], status: 'Printing' }, { pending: new Map([['B', 'Shipped']]) }), ['A']);
  assert.equal(orders[0].status, 'Printing');
  assert.equal(orders[1].status, 'New', 'our change waiting to be saved stays');
  assert.equal(orders[1]._saved, 'Printing');
  assert.deepEqual(applyLiveStatus(orders, { ids: ['A'], status: 'Lost' }), []);
  assert.deepEqual(applyLiveStatus(orders, { ids: 'A', status: 'New' }), []);
  assert.deepEqual(applyLiveStatus(orders, {}), []);
});

test('newOrdersText and piecesText: the new-order toast', () => {
  const lines = [{ type: 'catalog', qty: 2 }, { type: 'design', qty: 1 }];
  assert.equal(newOrdersText([{ id: 'PST-AB12', city: 'Casablanca', lines }]), 'New order · PST-AB12 · Casablanca · 3 posters');
  assert.equal(piecesText({ lines: [{ type: 'catalog', qty: 1 }, { type: 'iris', qty: 1 }] }), '1 poster + 1 Iris');
  assert.equal(piecesText({ items: '2 × Iris Duo · A5 = 538 MAD\nDelivery: 35 MAD' }), '2 Iris');
  assert.equal(piecesText({ items: '', qty: 4 }), '4 posters');
  assert.equal(newOrdersText([{ id: 'A', city: '' , qty: 1 }]), 'New order · A · 1 poster');
  assert.equal(newOrdersText([{ id: 'A' }, { id: 'B' }, { id: 'C' }]), '3 new orders');
  assert.equal(newOrdersText([]), '');
});

test('titleWithCount: "(2) Orders · Postry admin", replaced not stacked, cleared at 0', () => {
  assert.equal(titleWithCount('Orders · Postry admin', 2), '(2) Orders · Postry admin');
  assert.equal(titleWithCount('(2) Orders · Postry admin', 3), '(3) Orders · Postry admin');
  assert.equal(titleWithCount('(3) PST-AB12 · Postry admin', 0), 'PST-AB12 · Postry admin');
  assert.equal(titleWithCount('Orders', 120), '(99+) Orders');
});
