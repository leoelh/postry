// The owner pages' pure helpers (src/lib/owner.js, src/lib/charts.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  viewFor, money, signedMoney, pct, change, marginTone, checkSetting, tierWarnings, previewTotals, settingChanges,
  chunkRanges, toBase64, UPLOAD_CHUNK, nameFromFile, filterProducts, byPosition, periodRange, addDays,
} from '../src/lib/owner.js';
import { niceScale, profitAdsChart, marginChart, waterfallChart, hBars } from '../src/lib/charts.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { priceCart } from '../src/lib/pricing.js';

test('staff never open Settings, Profit, Expenses, Team or Archive; everyone opens Products', () => {
  for (const v of ['settings', 'profit', 'analytics', 'expenses', 'team', 'archive']) {
    assert.equal(viewFor(v, 'staff'), 'list', v);
    assert.equal(viewFor(v, undefined), 'list', v);
    assert.equal(viewFor(v, 'owner'), v, v);
  }
  assert.equal(viewFor('products', 'staff'), 'products');
  assert.equal(viewFor('print', 'staff'), 'print');
  assert.equal(viewFor('nope', 'owner'), 'list');
});

test('money has 2 decimals at most, and profit carries its sign', () => {
  assert.equal(money(1234.5), '1,234.5 MAD');
  assert.equal(money(10.006), '10.01 MAD');
  assert.equal(money(80), '80 MAD');
  assert.equal(signedMoney(120), '+120 MAD');
  assert.equal(signedMoney(-35.554), '−35.55 MAD');
  assert.equal(signedMoney(0), '0 MAD');
  assert.equal(pct(41.26), '41.3%');
  assert.equal(pct(null), '—');
  assert.equal(change(120, 100), 20);
  assert.equal(change(5, 0), null);
  assert.deepEqual([marginTone(45), marginTone(40), marginTone(20), marginTone(19.9), marginTone(null)], ['good', 'ok', 'ok', 'bad', '']);
});

test('settings validation mirrors the server', () => {
  const money = { type: 'money' };
  assert.deepEqual(checkSetting(money, '149'), { value: 149 });
  assert.deepEqual(checkSetting(money, '12,5'), { value: 12.5 });
  assert.equal(checkSetting(money, 'abc').error, 'Enter a number');
  assert.equal(checkSetting(money, '').error, 'Enter a number');
  assert.equal(checkSetting(money, '-1').error, 'Can’t be negative');
  assert.equal(checkSetting({ type: 'int' }, '2.5').error, 'Enter a whole number');
  assert.equal(checkSetting({ type: 'percent' }, '120').error, 'At most 100');
  assert.equal(checkSetting({ type: 'rate' }, '0').error, 'Must be more than 0');
  assert.deepEqual(checkSetting({ type: 'bool' }, false), { value: false });
  assert.deepEqual(checkSetting({ type: 'select', options: ['Confirmed', 'Printing'] }, 'Printing'), { value: 'Printing' });
  assert.ok(checkSetting({ type: 'select', options: ['Confirmed'] }, 'Shipped').error);
  assert.deepEqual(checkSetting({ type: 'phone' }, '+212 703-530147'), { value: '212703530147' });
  assert.ok(checkSetting({ type: 'url' }, 'http://x.com').error);
});

test('a price per poster that goes up with more posters is a warning', () => {
  const s = { ...DEFAULT_SETTINGS };
  assert.deepEqual(tierWarnings(s), []);
  assert.deepEqual(tierWarnings({ ...s, a4_price_2: Number(s.a4_price_1) + 10 }), ['A4: 2 posters cost more each than 1']);
  assert.deepEqual(tierWarnings({ ...s, a3_price_3plus: Number(s.a3_price_2) + 1 }), ['A3: 3+ posters cost more each than 2']);
});

test('the live preview prices the four example carts with the site’s priceCart', () => {
  const s = { ...DEFAULT_SETTINGS };
  const p = previewTotals(s);
  assert.deepEqual(p.map((x) => x.label), ['1 A4', '3 A4', '2 A4 + 1 A3', 'Iris duo']);
  assert.equal(p[0].total, priceCart([{ type: 'catalog', size: 'a4', qty: 1 }], s).total);
  assert.equal(p[1].total, priceCart([{ type: 'catalog', size: 'a4', qty: 3 }], s).total);
  assert.equal(p[2].total, priceCart([{ type: 'catalog', size: 'a4', qty: 2 }, { type: 'catalog', size: 'a3', qty: 1 }], s).total);
  assert.equal(p[3].total, priceCart([{ type: 'iris', eyes: 2, qty: 1 }], s).total);
  // Editing a price moves the preview at once.
  assert.equal(previewTotals({ ...s, a4_price_1: 200 })[0].total, 200 + (Number(s.delivery_fee) || 0) * (p[0].delivery ? 1 : 0));
});

test('only the settings that really change are sent, with the value the page showed', () => {
  const rows = [
    { key: 'a4_price_1', type: 'money', value: 149 },
    { key: 'store_open', type: 'bool', value: true },
    { key: 'whatsapp', type: 'phone', value: '212703530147' },
  ];
  assert.deepEqual(settingChanges(rows, { a4_price_1: '149', store_open: true }), []);
  assert.deepEqual(settingChanges(rows, { a4_price_1: '139', store_open: false, whatsapp: '212703530147' }), [
    { key: 'a4_price_1', value: 139, was: 149 },
    { key: 'store_open', value: false, was: true },
  ]);
});

test('chunked upload: 3 MB chunks whose base64 join into the whole file’s base64', () => {
  const size = UPLOAD_CHUNK * 2 + 12345;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) % 256;
  const ranges = chunkRanges(size);
  assert.equal(ranges.length, 3);
  assert.deepEqual(ranges[0], [0, UPLOAD_CHUNK]);
  assert.deepEqual(ranges[2], [UPLOAD_CHUNK * 2, size]);
  assert.equal(UPLOAD_CHUNK % 3, 0);
  const parts = ranges.map(([a, b]) => toBase64(bytes.subarray(a, b)));
  parts.slice(0, -1).forEach((p) => assert.equal(p.length, (UPLOAD_CHUNK / 3) * 4)); // no padding in the middle
  assert.equal(parts.join(''), Buffer.from(bytes).toString('base64'));
  assert.deepEqual(chunkRanges(10), [[0, 10]]);
});

test('a first English name from the file name', () => {
  assert.equal(nameFromFile('sunset-over_the.sea (2).JPG'), 'Sunset over the sea');
  assert.equal(nameFromFile('IMG_2041.jpg'), '');
  assert.equal(nameFromFile('DSC 0001.png'), '');
});

test('product search and filters', () => {
  const list = [
    { id: 'P-1', row: 2, en: 'Sunset', fr: 'Coucher de soleil', ar: 'غروب', category: 'Nature', active: true, featured: false, position: 2 },
    { id: 'P-2', row: 3, en: 'Café', fr: 'Café', ar: 'مقهى', category: 'City', active: false, featured: true, position: 1 },
  ];
  assert.deepEqual(filterProducts(list, { q: 'cafe' }).map((p) => p.id), ['P-2']);
  assert.deepEqual(filterProducts(list, { q: 'p-1' }).map((p) => p.id), ['P-1']);
  assert.deepEqual(filterProducts(list, { q: 'غروب' }).map((p) => p.id), ['P-1']);
  assert.deepEqual(filterProducts(list, { active: 'off' }).map((p) => p.id), ['P-2']);
  assert.deepEqual(filterProducts(list, { featured: 'on', category: 'Nature' }), []);
  assert.deepEqual(list.slice().sort(byPosition).map((p) => p.id), ['P-2', 'P-1']);
});

test('Profit periods', () => {
  assert.deepEqual(periodRange('today', '2026-12-14'), { from: '2026-12-14', to: '2026-12-14' });
  assert.deepEqual(periodRange('7d', '2026-12-14'), { from: '2026-12-08', to: '2026-12-14' });
  assert.deepEqual(periodRange('month', '2026-12-14'), { from: '2026-12-01', to: '2026-12-14' });
  assert.deepEqual(periodRange('last', '2026-12-14'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(periodRange('last', '2027-01-05'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(periodRange('custom', '2026-12-14', { from: '2026-12-10', to: '2026-12-01' }), { from: '2026-12-10', to: '2026-12-10' });
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
});

test('charts: round axes, tooltips with exact MAD, and a sign on losses', () => {
  const s = niceScale(-35, 260);
  assert.ok(s.min <= -35 && s.max >= 260 && s.ticks.includes(0));
  const series = [
    { key: '2026-12-01', end: '2026-12-01', revenue: 353, orderCosts: 151, ads: 30, other: 0, profit: 172, margin: 48.7 },
    { key: '2026-12-02', end: '2026-12-02', revenue: 0, orderCosts: 0, ads: 30.5, other: 10, profit: -40.5, margin: null },
  ];
  const a = profitAdsChart(series, 'day', 360, 200);
  assert.ok(!/NaN|undefined/.test(a));
  assert.match(a, /Profit \+172 MAD/);
  assert.match(a, /Profit −40\.5 MAD \(loss\)/);
  assert.match(a, /Ad spend 30\.5 MAD/);
  assert.match(a, /ch-dot--loss/);
  const m = marginChart(series, 'day', 360, 200);
  assert.ok(!/NaN|undefined/.test(m));
  assert.match(m, /ch-target/);
  assert.match(m, /No revenue/);
  const w = waterfallChart([
    { key: 'revenue', label: 'Revenue', value: 353 }, { key: 'print', label: 'Printing', value: -30 },
    { key: 'ads', label: 'Ads', value: -400 }, { key: 'profit', label: 'Profit', value: -77, total: true },
  ], 360);
  assert.ok(!/NaN|undefined/.test(w));
  assert.match(w, /−77 MAD/);
  assert.match(w, /ch-wf-loss/);
  assert.equal(hBars([], 360), '');
  assert.match(hBars([{ label: 'Nature', value: -5, text: '−5 MAD' }], 360), /ch-zero/);
});
