// The 3-poster push: the cart bar's step and message for 1, 2, 3 and 5 posters
// with A4, A3 and mixed carts; X ("1 more poster for only X") is always
// priceCart's own difference; the tier table and the 3-pack offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceCart } from '../src/lib/pricing.js';
import { cartTier, tierMessage, tierRows, packOffer, addSize, extraFor, PACK_N } from '../src/lib/tiers.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';

// The brief's prices: 1 = 149, 2 = 109 each, 3+ = 99 each, free delivery from 3, −10% from 5.
const S = { ...DEFAULT_SETTINGS, a4_price_1: 149, a4_price_2: 109, a4_price_3plus: 99, a3_price_1: 199, a3_price_2: 159, a3_price_3plus: 149, delivery_fee: 35, free_delivery_from: 3, discount_from: 5, discount_percent: 10 };
const a4 = (qty = 1, id = 'x') => ({ type: 'catalog', id, size: 'a4', qty });
const a3 = (qty = 1, id = 'y') => ({ type: 'catalog', id, size: 'a3', qty });
const iris = (eyes = 2) => ({ type: 'iris', eyes, qty: 1 });
const msg = (items, s = S) => tierMessage(cartTier(items, s));
const X = (items, size, s = S) => priceCart([...items, { type: 'catalog', size, qty: 1 }], s).total - priceCart(items, s).total;

test('1 poster: "add 2 more → 99 each + free delivery" (A4), the A3 price for an A3 cart', () => {
  assert.deepEqual(msg([a4()]), { key: 'one', vars: { n: 2, each: 99 } });
  assert.deepEqual(msg([a3()]), { key: 'one', vars: { n: 2, each: 149 } });
  const t = cartTier([a4()], S);
  assert.equal(t.step, 1);
  assert.equal(t.free3, true);
  // No free delivery at 3 in Settings: the message doesn't promise it.
  assert.deepEqual(msg([a4()], { ...S, free_delivery_from: 5 }), { key: 'oneNoFree', vars: { n: 2, each: 99 } });
  assert.deepEqual(msg([a4()], { ...S, free_delivery_from: 0 }), { key: 'oneNoFree', vars: { n: 2, each: 99 } });
});

test('2 posters: "1 more for only X" where X is the real priceCart difference (44 for A4 at these prices)', () => {
  // 2 × 109 + 35 = 253 → 3 × 99 = 297: 44 more.
  assert.deepEqual(msg([a4(2)]), { key: 'two', vars: { x: 44, each: 99 } });
  assert.equal(cartTier([a4(2)], S).extra, 297 - 253);
  // A3: 2 × 159 + 35 = 353 → 3 × 149 = 447: 94 more.
  assert.deepEqual(msg([a3(2)]), { key: 'two', vars: { x: 94, each: 149 } });
  // Mixed, A3 added last: the third is an A3.
  const mixed = [a4(1), a3(1)];
  assert.equal(addSize(mixed), 'a3');
  assert.equal(cartTier(mixed, S).extra, X(mixed, 'a3'));
  const mixed2 = [a3(1), a4(1)];
  assert.equal(addSize(mixed2), 'a4');
  assert.equal(cartTier(mixed2, S).extra, X(mixed2, 'a4'));
  // With an Iris in the cart (free delivery already): still the real difference, no "free delivery" promise.
  const withIris = [a4(2), iris()];
  const t = cartTier(withIris, S);
  assert.equal(t.extra, X(withIris, 'a4'));
  assert.equal(t.free3, false);
  assert.equal(msg(withIris).key, 'twoNoFree');
});

test('X is always priceCart\'s own difference, whatever the prices', () => {
  const settings = [S, DEFAULT_SETTINGS, { ...S, a4_price_2: 129, delivery_fee: 40 }, { ...S, free_delivery_from: 0 }, { ...S, discount_from: 3, discount_percent: 15 }];
  const carts = [[a4(2)], [a3(2)], [a4(1), a3(1)], [a3(1), a4(1)], [a4(1, 'p'), a4(1, 'q')], [a4(2), iris(1)], [{ type: 'design', size: 'a3', qty: 2 }]];
  for (const s of settings) for (const c of carts) {
    const t = cartTier(c, s);
    assert.equal(t.kind, 'two');
    assert.equal(t.extra, X(c, t.size, s), JSON.stringify({ c, s: [s.a4_price_2, s.delivery_fee] }));
    assert.equal(extraFor(c, 1, t.size, s), t.extra);
  }
});

test('3 posters: best price unlocked, the next −10% from 5; 5 posters: the extra −10% applied', () => {
  const next = { a4: 99, a3: 149 }; // what one more costs: three is a price, not a limit
  assert.deepEqual(msg([a4(3)]), { key: 'bestNext', vars: { n: 2, pct: 10, ...next } });
  assert.deepEqual(msg([a4(1), a3(2)]), { key: 'bestNext', vars: { n: 2, pct: 10, ...next } });
  assert.deepEqual(msg([a4(4)]), { key: 'bestNext', vars: { n: 1, pct: 10, ...next } });
  assert.deepEqual(msg([a4(5)]), { key: 'bestDiscount', vars: { pct: 10 } });
  assert.deepEqual(msg([a4(2), a3(3)]), { key: 'bestDiscount', vars: { pct: 10 } });
  assert.equal(cartTier([a4(5)], S).step, 3);
  // No discount in Settings: just the best price.
  assert.deepEqual(msg([a4(5)], { ...S, discount_from: 0 }), { key: 'best', vars: next });
  assert.deepEqual(msg([a4(3)], { ...S, discount_percent: 0 }), { key: 'best', vars: next });
});

test('no poster: Iris only, or an empty cart', () => {
  assert.equal(msg([iris()]).key, 'iris');
  assert.equal(msg([]).key, 'start');
  assert.equal(cartTier([], S).step, 0);
  // Own designs count like posters (same tiers).
  assert.equal(cartTier([{ type: 'design', size: 'a4', qty: 1 }], S).kind, 'one');
});

test('tier table and the 3-pack offer come from Settings', () => {
  assert.deepEqual(tierRows('a4', S), [{ n: 1, each: 149, free: false }, { n: 2, each: 109, free: false }, { n: 3, each: 99, free: true }]);
  assert.deepEqual(tierRows('a3', S).map((r) => r.each), [199, 159, 149]);
  const p = packOffer('a4', S);
  assert.equal(PACK_N, 3);
  assert.deepEqual([p.total, p.each, p.free, p.delivery], [297, 99, true, 0]);
  // Compared with the single-poster price: 3 × 149 + 35 = 482.
  assert.deepEqual([p.single, p.save], [482, 185]);
  const mix = packOffer(['a3', 'a4', 'a4'], S);
  assert.equal(mix.total, priceCart([{ type: 'catalog', size: 'a3', qty: 1 }, { type: 'catalog', size: 'a4', qty: 2 }], S).total);
  assert.equal(mix.single, 199 + 149 + 149 + 35);
});
