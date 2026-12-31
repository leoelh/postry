// The poster tiers (1 · 2 · 3+) as the customer sees them: the cart's progress
// bar, its encouragement line, the product window's tier table and the 3-pack
// offers. Every number comes from priceCart and the Settings prices: nothing
// here knows a price. Pure, so tests/tiers.test.mjs covers it.
import { hasOwnPrice, isPoster, priceCart, unitPrice } from './pricing.js';

/** The pack the site pushes: 3 posters (price tier 3+, free delivery when free_delivery_from ≤ 3). */
export const PACK_N = 3;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const poster = (size) => ({ type: 'catalog', size: size === 'a3' ? 'a3' : 'a4', qty: 1 });

/**
 * The size a poster added from the cart takes: the size of the cart's latest
 * poster line (A4 when there is none). "Complete your set" adds in that size.
 */
export function addSize(items) {
  const last = [...(items || [])].reverse().find(isPoster);
  return last?.size === 'a3' ? 'a3' : 'a4';
}

/** What `k` more posters of `size` would cost on top of this cart: priceCart's own difference. */
export function extraFor(items, k, size, s) {
  const base = Array.isArray(items) ? items : [];
  const more = Array.from({ length: k }, () => poster(size));
  return priceCart([...base, ...more], s).total - priceCart(base, s).total;
}

/**
 * Where the cart stands on the ladder, and what to say.
 *   step   0 (no poster) · 1 · 2 · 3 (3 or more)
 *   kind   'none' · 'iris' (Iris only) · 'gift' (only photo gifts with their own price:
 *          "add 2 more, 99 each" would not be true) · 'one' · 'two' · 'best'
 *   size   the size used for the next poster (addSize)
 *   need   posters missing to reach 3
 *   each3  the price of one poster of `size` at 3+
 *   next   { a4, a3 }: what one more poster costs once the offer is reached (it never stops at 3)
 *   free3  free delivery once 3 are in (and not free already)
 *   extra  kind 'two': what the third poster adds to the total (priceCart difference)
 *   discount  { from, pct, need, on }: the extra % from discount_from posters (null when not offered above 3)
 */
export function cartTier(items, s) {
  const list = Array.isArray(items) ? items : [];
  const r = priceCart(list, s);
  const posters = r.posterCount;
  const size = addSize(list);
  const need = Math.max(0, PACK_N - posters);
  const at3 = priceCart([...list, ...Array.from({ length: need }, () => poster(size))], s);
  const from = num(s.discount_from);
  const pct = num(s.discount_percent);
  const discount = from > 0 && pct > 0 ? { from, pct, need: Math.max(0, from - posters), on: posters >= from } : null;
  const out = {
    posters, iris: r.irisCount, step: Math.min(PACK_N, posters), size, need,
    each3: unitPrice(size, Math.max(PACK_N, posters), s),
    next: { a4: unitPrice('a4', Math.max(PACK_N, posters + 1), s), a3: unitPrice('a3', Math.max(PACK_N, posters + 1), s) },
    free3: at3.freeDelivery && !r.freeDelivery,
    freeNow: r.freeDelivery,
    extra: 0, discount,
    kind: posters === 0 ? (r.irisCount ? 'iris' : 'none') : list.filter(isPoster).every((i) => hasOwnPrice(i, s)) ? 'gift' : posters === 1 ? 'one' : posters === 2 ? 'two' : 'best',
  };
  if (posters === 2 && out.kind === 'two') out.extra = extraFor(list, 1, size, s);
  return out;
}

/**
 * The line under the bar, as { key, vars } for the strings in src/i18n
 * (cart.tiers): the page fills the words, this decides which and with what.
 * Amounts are numbers; the page formats them.
 */
export function tierMessage(t) {
  switch (t.kind) {
    case 'one': return { key: t.free3 ? 'one' : 'oneNoFree', vars: { n: t.need, each: t.each3 } };
    case 'two': return { key: t.free3 ? 'two' : 'twoNoFree', vars: { x: t.extra, each: t.each3 } };
    case 'best':
      if (t.discount?.on) return { key: 'bestDiscount', vars: { pct: t.discount.pct } };
      if (t.discount) return { key: 'bestNext', vars: { n: t.discount.need, pct: t.discount.pct, ...t.next } };
      return { key: 'best', vars: { ...t.next } };
    case 'iris': return { key: 'iris', vars: {} };
    case 'gift': return { key: 'gift', vars: {} };
    default: return { key: 'start', vars: { each: t.each3 } };
  }
}

/** The product window's little table: price of one poster of `size` with 1, 2 and 3+ in the cart. */
export function tierRows(size, s) {
  return [1, 2, PACK_N].map((n) => {
    const r = priceCart([{ type: 'catalog', size, qty: n }], s);
    return { n, each: unitPrice(size, n, s), free: r.freeDelivery };
  });
}

/**
 * A 3-pack of one size (or the sizes given): its total, the price of one, free
 * delivery, and how it compares with the single-poster price (each poster at
 * the 1-poster price, plus delivery): `single` and `save`.
 */
export function packOffer(sizes, s) {
  const list = (Array.isArray(sizes) ? sizes : Array.from({ length: PACK_N }, () => sizes || 'a4')).map(poster);
  const r = priceCart(list, s);
  const single = list.reduce((n, l) => n + unitPrice(l.size, 1, s), 0) + num(s.delivery_fee);
  return { n: list.length, total: r.total, goods: r.total - r.delivery, each: Math.round((r.total - r.delivery) / Math.max(1, list.length)), free: r.freeDelivery, delivery: r.delivery, single, save: Math.max(0, single - r.total) };
}
