// The Ameex workflow helpers of the admin page (src/lib/admin.js): Ready to
// ship, Needs attention, Cash from Ameex, the pickup sheet and the rows of the
// bulk review table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readyToShip, filterOrders, countByStatus, ameexTrouble, ameexSentAt, needsAttention, cashFromAmeex, pickupList,
  ameexPhone, bulkProblems, bulkBlocked, chunk, parcelCod, ameexProductText,
} from '../src/lib/admin.js';

const NOW = new Date(2026, 11, 14, 18, 0); // Monday 14 December 2026, 18:00 (local)
const sentLine = (d, code = 'MRK1') =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · Sent to Ameex: ${code} · COD 200 DH · owner@example.com`;
const daysAgo = (n, h = 10) => new Date(2026, 11, 14 - n, h, 5);
const parcel = (id, o = {}) => ({
  id, name: `Name ${id}`, phone: '0612345678', city: 'Rabat', date: daysAgo(5).toISOString(), total: 300, advancePaid: false, advanceAmount: 0,
  status: 'Shipped', courier: 'Ameex', tracking: `MRK-${id}`, codAmount: 300, courierCode: 'PICKED_UP', courierStatus: 'Ramassé', courierAt: daysAgo(1).toISOString(),
  log: `2026-12-09 09:00 · New → Confirmed · owner@example.com\n${sentLine(daysAgo(2), `MRK-${id}`)}`, ...o,
});

test('ready to ship: Confirmed without Tracking; the filter and the pill count', () => {
  const orders = [
    { id: 'a', status: 'Confirmed', tracking: '' },
    { id: 'b', status: 'Confirmed', tracking: 'MRK-1', courier: 'Ameex' },
    { id: 'c', status: 'New', tracking: '' },
    { id: 'd', status: 'Confirmed', tracking: '  ' },
    { id: 'e', status: 'Confirmed', tracking: '', test: true },
  ];
  assert.deepEqual(orders.filter(readyToShip).map((o) => o.id), ['a', 'd', 'e']);
  assert.deepEqual(filterOrders(orders, { status: 'ready' }).map((o) => o.id), ['a', 'd'], 'tests hidden by default');
  assert.deepEqual(filterOrders(orders, { status: 'ready', hideTests: false }).map((o) => o.id), ['a', 'd', 'e']);
  assert.equal(countByStatus(orders).ready, 2);
});

test('delivery problems: the codes and their _SMS / _TEAM variants, nothing else', () => {
  ['NO_ANSWER', 'NO_ANSWER_SMS', 'NO_ANSWER_TEAM', 'POSTPONED', 'POSTPONED_TEAM', 'UNREACHABLE', 'UNREACHABLE_TEAM', 'VOICEMAIL', 'VOICEMAIL_TEAM',
    'WRONG_NUMBER', 'REFUSE', 'OUT_OF_AREA', 'RESEND_NEW_CITY', ' no_answer '].forEach((c) => assert.equal(ameexTrouble(c), true, c));
  ['DELIVERED', 'PICKED_UP', 'NEW_PARCEL', 'RETURNED', 'REFUNDED', 'CANCELED', 'NO_ANSWERED', '', null].forEach((c) => assert.equal(ameexTrouble(c), false, String(c)));
});

test('sent at: the "Sent to Ameex" line of the Status log (the last one)', () => {
  assert.equal(ameexSentAt({ log: '' }), null);
  assert.equal(ameexSentAt({ log: '2026-12-10 09:00 · New → Confirmed · x' }), null);
  const d = ameexSentAt({ log: `2026-12-10 09:00 · New → Confirmed · x\n2026-12-12 14:35 · Sent to Ameex (sandbox): SBX-1 · COD 0 DH · y` });
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()], [2026, 11, 12, 14, 35]);
});

test('needs attention: stuck Ameex parcels, oldest sent first, days since sent; finished and test ones left out', () => {
  const orders = [
    parcel('new', { courierCode: 'NO_ANSWER', courierStatus: 'Pas de réponse', log: sentLine(daysAgo(1)) }),
    parcel('old', { courierCode: 'POSTPONED_TEAM', log: sentLine(daysAgo(6)) }),
    parcel('mid', { courierCode: 'REFUSE', log: sentLine(daysAgo(3)) }),
    parcel('fine', { courierCode: 'PICKED_UP' }),
    parcel('done', { courierCode: 'NO_ANSWER', status: 'Returned' }),
    parcel('test', { courierCode: 'NO_ANSWER', test: true }),
    parcel('other courier', { courierCode: 'NO_ANSWER', courier: 'Amana' }),
    parcel('no log', { courierCode: 'WRONG_NUMBER', log: '', date: daysAgo(9).toISOString() }),
  ];
  const list = needsAttention(orders, NOW);
  assert.deepEqual(list.map((x) => x.order.id), ['no log', 'old', 'mid', 'new']);
  assert.deepEqual(list.map((x) => x.days), [9, 6, 3, 1]);
});

test('cash from Ameex: owed = delivered, not paid (COD sent); paid = "Remboursé" this month; tests left out', () => {
  const orders = [
    parcel('d1', { status: 'Delivered', codAmount: 220, statusAt: daysAgo(3).toISOString() }),
    parcel('d2', { status: 'Delivered', codAmount: null, total: 300, advancePaid: true, advanceAmount: 80, statusAt: daysAgo(5).toISOString() }),
    parcel('paid now', { status: 'Delivered', courierCode: 'REFUNDED', codAmount: 150, courierAt: daysAgo(2).toISOString() }),
    parcel('paid before', { status: 'Delivered', courierCode: 'REFUNDED', codAmount: 999, courierAt: new Date(2026, 10, 28).toISOString() }),
    parcel('shipped', { status: 'Shipped', codAmount: 500 }),
    parcel('test', { status: 'Delivered', codAmount: 400, test: true }),
  ];
  const c = cashFromAmeex(orders, NOW);
  assert.deepEqual(c.owed.list.map((x) => [x.order.id, x.amount]), [['d2', 220], ['d1', 220]], 'oldest delivery first; no COD sent: total − advance');
  assert.equal(c.owed.total, 440);
  assert.deepEqual(c.paid.list.map((x) => x.order.id), ['paid now']);
  assert.equal(c.paid.total, 150);
  assert.equal(parcelCod({ codAmount: 0, total: 300 }), 0, 'COD 0 sent stays 0');
});

test('pickup sheet: the parcels sent that day, in the order sent, with the COD total; tests left out', () => {
  const at = (h, m) => new Date(2026, 11, 14, h, m);
  const orders = [
    parcel('second', { log: sentLine(at(15, 10), 'MRK-2'), tracking: 'MRK-2', codAmount: 120 }),
    parcel('first', { log: sentLine(at(9, 30), 'MRK-1'), tracking: 'MRK-1', codAmount: 0 }),
    parcel('yesterday', { log: sentLine(daysAgo(1)) }),
    parcel('test', { log: sentLine(at(11, 0)), test: true }),
    { id: 'not sent', status: 'Confirmed', tracking: '', log: '' },
  ];
  const p = pickupList(orders, NOW);
  assert.deepEqual(p.list.map((x) => [x.order.id, x.code, x.cod]), [['first', 'MRK-1', 0], ['second', 'MRK-2', 120]]);
  assert.equal(p.count, 2);
  assert.equal(p.cod, 120);
  assert.equal(pickupList(orders, daysAgo(1)).count, 1);
});

test('product text: as the server sends it to Ameex', () => {
  assert.equal(ameexProductText({ lines: [{ type: 'catalog', size: 'A4', qty: 2 }, { type: 'catalog', size: 'a3', qty: 1 }, { type: 'catalog', size: 'A4', qty: 1 }, { type: 'iris', name: 'Iris Duo', qty: 1 }] }),
    '3 posters A4 + 1 poster A3 + 1 Iris Duo');
});

test('phones: the server rule (06/07/05, +212, Arabic digits)', () => {
  assert.equal(ameexPhone('+212 6 12 34 56 78'), '0612345678');
  assert.equal(ameexPhone('٠٦١٢٣٤٥٦٧٨'), '0612345678');
  assert.equal(ameexPhone('0522-12-34-56'), '0522123456');
  ['12345', '0812345678', '06123456', '', null].forEach((p) => assert.equal(ameexPhone(p), '', String(p)));
});

test('bulk rows: blocking problems vs the ones that only untick; the server\'s fixed problems win', () => {
  const row = { receiver: 'Salma', phone: '0612345678', cityId: '129', cod: '220', test: false, problems: [] };
  assert.deepEqual(bulkProblems(row), []);
  assert.deepEqual(bulkProblems({ ...row, cityId: '' }), ['city']);
  assert.deepEqual(bulkProblems({ ...row, phone: '123' }), ['phone']);
  assert.deepEqual(bulkProblems({ ...row, cod: '0' }), ['cod-zero']);
  assert.deepEqual(bulkProblems({ ...row, cod: '-5' }), ['cod-negative']);
  assert.deepEqual(bulkProblems({ ...row, cod: 'abc' }), ['cod']);
  assert.deepEqual(bulkProblems({ ...row, receiver: ' ' }), ['receiver']);
  assert.deepEqual(bulkProblems({ ...row, test: true }), ['test']);
  assert.deepEqual(bulkProblems({ ...row, problems: ['sent'] }), ['sent']);
  assert.equal(bulkBlocked({ ...row, cod: '0' }), false, 'COD 0 can be sent once ticked');
  assert.equal(bulkBlocked({ ...row, test: true }), false, 'a Test order can be sent (sandbox)');
  ['city', 'phone', 'cod', 'cod-negative', 'receiver'].forEach((p) => assert.equal(bulkBlocked({ ...row, ...{ city: { cityId: '' }, phone: { phone: '1' }, cod: { cod: 'x' }, 'cod-negative': { cod: '-1' }, receiver: { receiver: '' } }[p] }), true, p));
  assert.equal(bulkBlocked({ ...row, problems: ['not-confirmed'] }), true);
});

test('batches of 20', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(chunk(Array.from({ length: 45 }, (_, i) => i), 20).map((g) => g.length).join(','), '20,20,5');
  assert.deepEqual(chunk([], 20), []);
});
