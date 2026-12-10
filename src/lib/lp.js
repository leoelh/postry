// Pure logic of the ad landing pages (/lp/*, /ar/lp-*), tested in tests/lp.test.mjs.
// No DOM and no catalog import, so the browser bundle stays small.
import { GROUPS, AVOID, FAN, FAN_ALIAS } from '../data/lp-posters.js';
import { priceCart, unitPrice } from './pricing.js';

const nameOf = (p) => p.name?.en || p.name?.fr || '';

/** Products an ad page may show: no swear words, and no id shared by two posters
 *  (the order only carries the id, so the wrong one could be printed). */
export function eligible(products) {
  const n = new Map();
  products.forEach((p) => n.set(p.id, (n.get(p.id) || 0) + 1));
  return products.filter((p) => n.get(p.id) === 1 && !AVOID.test(nameOf(p)));
}

/** The posters of a group from lp-posters.js: hand-picked names first, then its rule. */
export function postersFor(key, products, max = Infinity) {
  const g = GROUPS[key];
  if (!g) return [];
  const pool = eligible(products).filter((p) => !g.not?.test(nameOf(p)));
  const first = (g.first ?? []).map((n) => pool.find((p) => nameOf(p) === n)).filter(Boolean);
  const rest = pool.filter((p) => g.cats.includes(p.category) && (!g.words || g.words.test(nameOf(p))));
  return [...new Set([...first, ...rest])].slice(0, max);
}

/** Posters ticked "Featured" in the sheet (the owner's picks, not sales figures). */
export const favourites = (products, max = Infinity) => eligible(products).filter((p) => p.featured).slice(0, max);

/** ?v= and ?c= from the address: anything unknown gives 'a' / 'fav'. */
export function readParams(search) {
  const q = new URLSearchParams(search);
  const c = String(q.get('c') || '').trim().toLowerCase();
  const key = FAN_ALIAS[c] ?? c;
  return { v: String(q.get('v') || '').toLowerCase() === 'b' ? 'b' : 'a', c: FAN.includes(key) ? key : 'fav' };
}

/** Next poster for a slot: the first one of the pool not on the wall, after the current one. */
export function nextSwap(pool, wall, current) {
  const at = pool.indexOf(current);
  for (let i = 1; i <= pool.length; i++) {
    const id = pool[(at + i) % pool.length];
    if (!wall.includes(id)) return id;
  }
  return current;
}

/** Totals of n posters of one size, straight from the Settings tiers. */
export function bundle(n, size, s) {
  const r = priceCart([{ type: 'catalog', size, qty: n }], s);
  return { n, unit: unitPrice(size, n, s), total: r.total, discount: r.discount, delivery: r.delivery, free: r.freeDelivery };
}
/** Prints still missing for free delivery (0: already free, or never offered). */
export function toFree(items, s) {
  const r = priceCart(items, s);
  if (r.freeDelivery || !(Number(s.free_delivery_from) > 0)) return 0;
  return Math.max(0, Number(s.free_delivery_from) - r.posterCount - r.irisCount);
}
