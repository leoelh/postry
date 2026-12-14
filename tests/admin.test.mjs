import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  intlPhone, waLink, telLink, dateRange, matches, filterOrders, countByStatus, ownerTotals,
  headStats, parseItems, itemsShort, renderTemplate, templateFor, remainingOf, rangeIds, printQueue, STATUSES, PIPELINE,
  driveFileId, driveOpenUrl, driveDownloadUrl, lineFiles, orderFiles,
} from '../src/lib/admin.js';

const base = { id: 'PST-261207-A7K2', name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', total: 353, courier: 'Ameex', tracking: '', lang: 'fr', status: 'New', date: '2026-12-07T10:00:00.000Z', flags: [], test: false,
  items: '1 × Toi contre toi · A3 = 159 MAD\n1 × Le canard perplexe · A3 = 159 MAD\nDelivery: 35 MAD' };

test('statuses: 11, in pipeline order; keys 1-9 for the nine set by hand', async () => {
  const { KEY_STATUSES, COLLAPSED } = await import('../src/lib/admin.js');
  assert.deepEqual(STATUSES, ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Courier success', 'Courier failed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled']);
  assert.deepEqual(PIPELINE, STATUSES, 'the board columns follow the pipeline');
  assert.deepEqual(KEY_STATUSES, STATUSES.filter((s) => !s.startsWith('Courier')));
  assert.deepEqual(COLLAPSED, ['Delivered', 'Returned', 'Cancelled']);
});

test('phone links use the Moroccan country code', () => {
  assert.equal(intlPhone('0612345678'), '212612345678');
  assert.equal(intlPhone('+212 6 12 34 56 78'), '212612345678');
  assert.equal(telLink('0712345678'), 'tel:+212712345678');
  assert.match(waLink('0612345678', 'Salut & merci'), /^https:\/\/wa\.me\/212612345678\?text=Salut%20%26%20merci$/);
});

const CONFIRM = 'Salam {first name} 👋\n🧾 Commande: {order ID}\n🖼️ Les posters:\n{items}\n🚚 Livraison: {fee}\n💰 Total: {total} DH\n💳 Avance: {advance} DH\n💵 Le reste: {remaining} DH\n📍 Adresse: {address}, {city}\n{payment info}\n{unknown}';

test('WhatsApp templates: items, fee, advance and balance filled in', () => {
  const msg = renderTemplate(CONFIRM, base, { advance: 80, info: 'CIH 123' });
  assert.equal(msg, [
    'Salam Salma 👋', '🧾 Commande: PST-261207-A7K2', '🖼️ Les posters:',
    '- Toi contre toi, A3, x1: 159 DH', '- Le canard perplexe, A3, x1: 159 DH',
    '🚚 Livraison: 35 DH', '💰 Total: 353 DH', '💳 Avance: 80 DH', '💵 Le reste: 273 DH',
    '📍 Adresse: Agdal, rue 12, Rabat', 'CIH 123', '{unknown}',
  ].join('\n'));

  const iris = { ...base, total: 269, items: '1 × Iris Duo · 2 eyes · black background · merged = 269 MAD\n2 × Custom design · A4 · portrait = 218 MAD\nDiscount: -20 MAD\nDelivery: free' };
  const m2 = renderTemplate('{items}\n{fee}', iris);
  assert.equal(m2, '- Iris Duo (A5): 269 DH\n- Design perso, A4, x2: 218 DH\n- Remise: -20 DH\nGratuite');
  // lines from the server win over the text
  const withLines = { ...base, lines: [{ type: 'catalog', name: 'Wanted Nami', size: 'A4', qty: 3, total: 297 }] };
  assert.equal(renderTemplate('{items}', withLines), '- Wanted Nami, A4, x3: 297 DH');

  // the advance actually received counts, and {name} is the first name too
  const paid = { ...base, advancePaid: true, advanceAmount: 100, tracking: 'AMX9' };
  assert.equal(renderTemplate('Salam {name}: {tracking}, {remaining} DH', paid, { advance: 80 }), 'Salam Salma: AMX9, 253 DH');
  assert.equal(remainingOf({ total: 50 }, 80), 0, 'never below zero');
  assert.equal(renderTemplate('{payment info}', base), 'Ghadi nsiftolek les infos dyal l virement f message jay.', 'no RIB yet: the customer is told it comes next');

  assert.equal(templateFor('New'), 'New');
  assert.equal(templateFor('Awaiting advance'), 'New');
  assert.equal(templateFor('Shipped'), 'Shipped');
  assert.equal(templateFor('Delivered'), 'Delivered');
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

test('filters and counts: Test orders hidden unless asked; Flagged = tests and duplicates', () => {
  const orders = [
    base,
    { ...base, id: 'B', status: 'Delivered', city: 'Fès', date: '2026-11-01T10:00:00Z' },
    { ...base, id: 'C', flags: [{ type: 'duplicate', refs: ['PST-261207-A7K2'] }] },
    { ...base, id: 'D', test: true },
    { ...base, id: 'E', status: 'No answer' },
  ];
  assert.deepEqual(filterOrders(orders).map((o) => o.id), ['PST-261207-A7K2', 'B', 'C', 'E']);
  assert.deepEqual(filterOrders(orders, { status: 'test' }).map((o) => o.id), ['D']);
  assert.deepEqual(filterOrders(orders, { status: 'flagged' }).map((o) => o.id), ['C', 'D']);
  assert.deepEqual(filterOrders(orders, { status: 'Delivered' }).map((o) => o.id), ['B']);
  assert.deepEqual(filterOrders(orders, { status: 'toconfirm' }).map((o) => o.id), ['PST-261207-A7K2', 'C', 'E']);
  assert.deepEqual(filterOrders(orders, { city: 'Fès' }).map((o) => o.id), ['B']);
  const now = new Date('2026-12-07T15:00:00');
  assert.deepEqual(filterOrders(orders, { range: dateRange('7d', now) }).map((o) => o.id), ['PST-261207-A7K2', 'C', 'E']);
  assert.deepEqual(filterOrders(orders, { range: dateRange('custom', now, { from: '2026-11-01', to: '2026-11-01' }) }).map((o) => o.id), ['B']);
  assert.deepEqual(filterOrders(orders, { hideTests: false }).map((o) => o.id), ['PST-261207-A7K2', 'B', 'C', 'D', 'E']);
  const c = countByStatus(orders);
  assert.equal(c.all, 4);
  assert.equal(c.New, 2);
  assert.equal(c.toconfirm, 3);
  assert.equal(c.flagged, 2);
  assert.equal(c.test, 1);
  assert.equal(countByStatus(orders, { hideTests: false }).New, 3);
});

test('header tiles: money for owners only; advances count as revenue, "to collect" is the balance', () => {
  const now = new Date('2026-12-09T15:00:00'); // a Wednesday
  const orders = [
    { ...base, status: 'New', date: '2026-12-09T09:00:00', total: 100, cost: 40, profit: 60 },
    { ...base, status: 'No answer', date: '2026-12-08T09:00:00', total: 200 },
    { ...base, status: 'Awaiting advance', date: '2026-12-08T09:00:00', total: 200 },
    { ...base, status: 'Shipped', date: '2026-12-05T09:00:00', total: 300, advancePaid: true, advanceAmount: 80, advanceDate: '2026-12-06T09:00:00' },
    { ...base, status: 'Printing', date: '2026-12-08T09:00:00', total: 250, advancePaid: true, advanceAmount: 80, advanceDate: '2026-12-08T10:00:00' },
    { ...base, status: 'Delivered', date: '2026-12-01T09:00:00', statusAt: '2026-12-08T10:00:00', total: 400, profit: 300, advancePaid: true, advanceAmount: 80, advanceDate: '2026-12-02T09:00:00' },
    { ...base, status: 'Delivered', date: '2026-12-01T09:00:00', statusAt: '2026-12-06T10:00:00', total: 999, profit: 998 }, // last week
    { ...base, status: 'New', date: '2026-12-09T10:00:00', total: 500, test: true },
  ];
  const s = headStats(orders, now, { money: true });
  assert.equal(s.toConfirm, 2);
  assert.equal(s.awaiting, 1);
  assert.equal(s.today, 1);
  assert.equal(s.todayValue, 100);
  assert.equal(s.inDelivery, 1);
  assert.equal(s.toCollect, 300 - 80);
  assert.equal(s.deliveredWeek, 1);
  assert.equal(s.advancesWeek, 1);
  assert.equal(s.revenueWeek, 80 + (400 - 80), 'this week\'s advance + the balance collected on delivery');
  assert.equal(s.deliveredWeekProfit, 300);
  const staff = headStats(orders, now, { money: false });
  assert.equal(staff.toConfirm, 2);
  assert.equal(staff.todayValue, null);
  assert.equal(staff.revenueWeek, null);
  assert.equal(staff.toCollect, null);
});

test('selection: shift-click takes the range in list order', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(rangeIds(ids, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(rangeIds(ids, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(rangeIds(ids, 'gone', 'c'), ['c']);
});

test('print queue: Confirmed orders with the advance paid, by size (Iris = A5)', () => {
  const lines = [
    { type: 'catalog', name: 'Wanted Nami', size: 'A4', qty: 2 },
    { type: 'design', name: 'Custom design', size: 'A3', qty: 1 },
    { type: 'iris', name: 'Iris Duo', size: 'A5', qty: 1 },
  ];
  const q = printQueue([
    { ...base, id: 'OK', status: 'Confirmed', advancePaid: true, lines },
    { ...base, id: 'NOPAY', status: 'Confirmed', advancePaid: false, lines },
    { ...base, id: 'LATER', status: 'Printing', advancePaid: true, lines },
    { ...base, id: 'TEST', status: 'Confirmed', advancePaid: true, test: true, lines },
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v.map((x) => `${x.order.id}:${x.line.name}:${x.index}`)])), {
    A4: ['OK:Wanted Nami:0'], A3: ['OK:Custom design:1'], A5: ['OK:Iris Duo:2'],
  });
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

test('owner totals (kept for reports)', () => {
  const t = ownerTotals([
    { ...base, status: 'Delivered', total: 353, cost: 115, profit: 238 },
    { ...base, status: 'Returned', total: 174, cost: 70, profit: 10 }, // 80 DH advance kept − 70 costs
    { ...base, status: 'Returned', total: 174, cost: 70, profit: null }, // costs missing: count what is known
  ]);
  assert.equal(t.profit, 238 + 10 - 70);
});

test('print files: Drive ids from /d/<id>/ and ?id=<id> links, links built from the id alone', () => {
  const id = '1AbC_def-GHIjklMNOpqrSTUvwxYZ0123';
  assert.equal(driveFileId(`https://drive.google.com/file/d/${id}/view?usp=drivesdk`), id);
  assert.equal(driveFileId(`https://drive.google.com/open?id=${id}`), id);
  assert.equal(driveFileId(`https://drive.google.com/uc?export=download&id=${id}`), id);
  assert.equal(driveFileId(`https://lh3.googleusercontent.com/d/${id}=w400`), id);
  assert.equal(driveFileId(''), '');
  assert.equal(driveFileId('https://example.com/poster.jpg'), '');
  assert.equal(driveFileId(undefined), '');
  assert.equal(driveOpenUrl(id), `https://drive.google.com/file/d/${id}/view`);
  assert.equal(driveDownloadUrl(id), `https://drive.google.com/uc?export=download&id=${id}`);
});

test('print files: per line, and every file of an order once for Download all', () => {
  const a = '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const b = '1BBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  const c = '1CCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
  const cat = { type: 'catalog', name: 'Majorelle', image: `https://drive.google.com/file/d/${a}/view` };
  assert.deepEqual(lineFiles(cat), [{ id: a, label: '' }]);
  assert.deepEqual(lineFiles({ type: 'catalog', name: 'Old', image: '' }), [], 'old orders: no file linked');
  const iris = { type: 'iris', name: 'Iris Duo' };
  assert.equal(lineFiles(iris, null), null, 'not known yet');
  assert.deepEqual(lineFiles(iris, [{ id: b }, { id: c }]), [{ id: b, label: 'Eye 1' }, { id: c, label: 'Eye 2' }]);
  assert.deepEqual(lineFiles({ type: 'design', name: 'Custom design' }, [{ id: b }]), [{ id: b, label: '' }]);
  assert.deepEqual(lineFiles({ type: 'design' }, [{ name: 'x.jpg' }, { id: 'javascript:alert(1)' }]), [], 'no id, no button');
  const lines = [cat, { ...cat }, iris];
  assert.deepEqual(orderFiles(lines, (i) => (i === 2 ? [{ id: b }, { id: c }] : null)), [a, b, c], 'the same picture twice downloads once');
  assert.deepEqual(orderFiles(lines), [a], 'uploads not known yet are left out');
});
