// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceCart, irisPrice } from '../src/lib/pricing.js';
import { DEFAULT_SETTINGS as S } from '../src/data/defaults.js';

const a4 = (qty = 1) => ({ type: 'catalog', size: 'a4', qty });
const a3 = (qty = 1) => ({ type: 'catalog', size: 'a3', qty });

test('single posters pay the 1-poster price plus delivery', () => {
  assert.equal(priceCart([a4()], S).total, 139 + 35);
  assert.equal(priceCart([a3()], S).total, 179 + 35);
});

test('two posters: 2-poster price, still paid delivery', () => {
  const r = priceCart([a4(), a3()], S);
  assert.equal(r.subtotal, 109 + 159);
  assert.equal(r.delivery, 35);
});

test('brief example: 2 x A4 + 1 x A3 = 347, free delivery', () => {
  const r = priceCart([a4(2), a3()], S);
  assert.equal(r.total, 347);
  assert.equal(r.delivery, 0);
});

test('5+ posters: 10% off the poster subtotal, rounded', () => {
  const r = priceCart([a4(5)], S);
  assert.equal(r.subtotal, 495);
  assert.equal(r.discount, 50); // 49.5 rounds to 50
  assert.equal(r.total, 445);
});

test('"Your design" posters share the same tiers as catalog posters', () => {
  const r = priceCart([a4(), { type: 'design', size: 'a4', qty: 2 }], S);
  assert.equal(r.posterCount, 3);
  assert.equal(r.subtotal, 3 * 99);
});

test('Iris prices by eyes, +extra per eye beyond 4', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((e) => irisPrice(e, S)), [219, 269, 319, 369, 419, 469]);
});

test('Iris ships free and does not change poster tiers or discount', () => {
  const r = priceCart([{ type: 'iris', eyes: 2 }, a4()], S);
  assert.equal(r.lines[1].unit, 139); // still the 1-poster price
  assert.equal(r.delivery, 0); // iris_free_delivery
  assert.equal(r.total, 269 + 139);
});

test('Iris counts toward the free-delivery threshold when iris_free_delivery is off', () => {
  const s = { ...S, iris_free_delivery: 'FALSE' };
  assert.equal(priceCart([{ type: 'iris', eyes: 1 }, a4()], s).delivery, 35);
  assert.equal(priceCart([{ type: 'iris', eyes: 1 }, a4(2)], s).delivery, 0);
});

test('settings may arrive as strings from the sheet', () => {
  const s = Object.fromEntries(Object.entries(S).map(([k, v]) => [k, String(v)]));
  assert.equal(priceCart([a4(2), a3()], s).total, 347);
});

test('nudges', () => {
  assert.deepEqual(priceCart([a4()], S).nudge, { kind: 'tier', add: 1, a4: 109, a3: 159, unlocksFree: false });
  assert.deepEqual(priceCart([a4(2)], S).nudge, { kind: 'tier', add: 1, a4: 99, a3: 149, unlocksFree: true });
  assert.deepEqual(priceCart([a4(3)], S).nudge, { kind: 'discount', add: 2, pct: 10 });
  assert.deepEqual(priceCart([a4(5)], S).nudge, { kind: 'best', pct: 10 });
  assert.equal(priceCart([], S).nudge, null);
});

// Owner's costs from the brief: A4 33, A3 50 (print + frame); per order:
// packaging 4 + delivery 40 + ads 25 = 69. Target: 40%+ margin after ads.
test('every A4/A3 mix of 1 to 8 posters keeps >= 40% margin after ads', () => {
  let worst = 1;
  for (let n = 1; n <= 8; n++) {
    for (let k = 0; k <= n; k++) {
      const r = priceCart([a4(n - k), a3(k)].filter((i) => i.qty > 0), S);
      const costs = (n - k) * 33 + k * 50 + 69;
      const margin = (r.total - costs) / r.total;
      worst = Math.min(worst, margin);
      assert.ok(margin >= 0.4, `${n - k} A4 + ${k} A3: margin ${(margin * 100).toFixed(1)}%`);
    }
  }
  console.log(`  worst margin across all mixes: ${(worst * 100).toFixed(1)}%`);
});
