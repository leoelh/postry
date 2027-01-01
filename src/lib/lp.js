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

// ---------- Packs: any number of frames, each a poster or the customer's photo ----------
/** The quick choices. A pack is never limited to them: "Add another poster" goes on from any of these. */
export const COUNTS = [1, 2, 3, 4, 6, 9];
/** One big A3 (two rows high) and the rest in A4 only tiles well in threes. */
export const mixable = (n) => n >= 3 && n % 3 === 0;
/** The size of each frame of a pack. */
export const packSizes = (n, mode) =>
  Array.from({ length: n }, (_, i) => (mode === 'a3' || (mode === 'mix' && mixable(n) && i === 0) ? 'a3' : 'a4'));
/** What a list of sizes is called: all A4, all A3, or a mix. */
export const packMode = (sizes) => (sizes.every((z) => z === 'a4') ? 'a4' : sizes.every((z) => z === 'a3') ? 'a3' : 'mix');
/**
 * The sizes of a pack with another number of frames. One with the usual sizes
 * keeps its pattern (3 -> 6 in a mix: two rows of the same); one the customer
 * put together keeps every size chosen, and new frames are A4 (A3 in an A3 pack).
 */
export function resizeSizes(sizes, n) {
  const mode = packMode(sizes);
  if (String(sizes) === String(packSizes(sizes.length, mode)) && (mode !== 'mix' || mixable(n))) return packSizes(n, mode);
  return Array.from({ length: n }, (_, i) => sizes[i] ?? (mode === 'a3' ? 'a3' : 'a4'));
}

/** What a pack costs on its own, from Settings. `each` is the rounded price of one frame. */
export function packPrice(sizes, s) {
  const r = priceCart(sizes.map((size) => ({ type: 'catalog', size, qty: 1 })), s);
  const goods = r.total - r.delivery;
  return { n: sizes.length, goods, each: Math.round(goods / Math.max(1, sizes.length)), total: r.total, delivery: r.delivery, free: r.freeDelivery, discount: r.discount };
}

/**
 * Price of one choice on a gift card, from Settings: 'iris:2' (eyes),
 * 'pack:3:mix' (frames, sizes), 'gift:love-letter:a4' (a photo gift) or 'poster:a4'.
 */
export function offerPrice(spec, s) {
  const [kind, a, b] = spec.split(':');
  const poster = (size) => ({ type: 'catalog', size, qty: 1 });
  const r = priceCart(kind === 'iris' ? [{ type: 'iris', eyes: Number(a), qty: 1 }] : kind === 'gift' ? [{ type: 'template', id: a, size: b, qty: 1 }] : kind === 'pack' ? packSizes(Number(a), b).map(poster) : [poster(a)], s);
  return { goods: r.total - r.delivery, delivery: r.delivery, free: r.freeDelivery };
}

// A slot is null (empty), { p: posterId, auto } or { u: upload }. `auto`: put there
// by the page, not chosen by the customer, so their photo may take its place.
const ids = (slots) => new Set(slots.map((x) => x?.p).filter(Boolean));
const fromPool = (slots, pool) => {
  const used = ids(slots);
  const id = pool.find((x) => !used.has(x));
  return id ? { p: id, auto: true } : null;
};
/** Empty slots filled from a list of poster ids, no poster twice. */
export function fillFrom(slots, pool) {
  const out = [];
  for (const x of slots) out.push(x ?? fromPool([...slots, ...out], pool));
  return out;
}
/** Another number of frames: what the customer chose stays as long as there is room. */
export function resizePack(slots, n, pool = []) {
  if (n >= slots.length) return fillFrom([...slots, ...Array(n - slots.length).fill(null)], pool);
  const rank = (x) => (!x ? 2 : x.auto ? 1 : 0);
  const keep = new Set(slots.map((x, i) => ({ i, r: rank(x) })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, n).map((x) => x.i));
  return slots.filter((_, i) => keep.has(i));
}
/** Where k new photos go: empty frames first, then the ones the page filled by itself. */
export function photoPlaces(slots, k) {
  const at = (test) => slots.map((x, i) => (test(x) ? i : -1)).filter((i) => i >= 0);
  return [...at((x) => !x), ...at((x) => x?.auto)].slice(0, k).sort((a, b) => a - b);
}

// ---------- Search in all the designs ----------
const plain = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u064b-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
// What customers type -> the sheet's category.
const WORDS = [
  [/^(foot|football|soccer|ballon|كوره|الكوره|sport)/, 'Sport'], [/^(voiture|auto|car|cars|طوموبيل|سياره)/, 'Voitures'],
  [/^(musique|music|rap|راب|موسيقي)/, 'Musique'], [/^(manga|anime|انمي|الانمي)/, 'Anime'],
  [/^(film|serie|cinema|movie|فيلم|افلام|سيري)/, 'Pop Culture'], [/^(drole|humour|funny|ضحك)/, 'Humour'],
  [/^(fille|girl|rose|pink|بنات|وردي)/, 'Girls'], [/^(motiv|gym|sport|موتيف)/, 'Motivation'],
];
/** Posters of a category whose names hold every word typed (any language). */
export function searchPosters(list, q = '', cat = '') {
  const words = plain(q).split(/\s+/).filter(Boolean);
  return list.filter((p) => {
    if (cat && p.category !== cat) return false;
    if (!words.length) return true;
    const hay = plain([p.name?.en, p.name?.fr, p.name?.ar, p.category].join(' '));
    return words.every((w) => hay.includes(w) || WORDS.some(([re, c]) => c === p.category && re.test(w)));
  });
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
/** Every design the picker offers: all of them, except an id shared by two posters (see eligible). */
export function searchable(products) {
  const n = new Map();
  products.forEach((p) => n.set(p.id, (n.get(p.id) || 0) + 1));
  return products.filter((p) => n.get(p.id) === 1);
}

/** A list with these ids first, in their order; the rest follows as it was. */
export function ordered(list, first) {
  const at = new Map(first.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
}
/** The best posters of several groups in turn: one of each, then the next of each. `skip`: ids shown elsewhere. */
export function mixOf(groups, products, rounds = 6, skip = []) {
  const lists = groups.map((k) => postersFor(k, products, rounds + skip.length).filter((p) => !skip.includes(p.id)).map((p) => p.id));
  return [...new Set(Array.from({ length: rounds }, (_, i) => lists.map((l) => l[i])).flat().filter(Boolean))];
}

// ---------- The photo gift pages (src/views/lp/PhotoGift.astro) ----------

/** The fully editable design: first on every photo gift page. */
export const OWN_DESIGN = 'make-it-yours';
/**
 * Every design, for one page: { own, more }. own: the fully editable one, then
 * the page's own list (src/data/lp/<page>.json) in its order; more: all the
 * others, so a new design shows up on every page by itself.
 */
export function pageDesigns(list, ids) {
  const own = [...new Set([OWN_DESIGN, ...ids])].map((id) => list.find((t) => t.id === id)).filter(Boolean);
  return { own, more: list.filter((t) => !own.includes(t)) };
}
/** Phones show this many designs, the others behind a button. */
export const FIRST_DESIGNS = 6;

/** "Order before 9 February": shown until that day begins, never after. Written into the page as it is (PhotoGift.astro). */
export function deadlineOn(date, now) {
  const [y, m, d] = String(date).split('-').map(Number);
  return now < new Date(y, m - 1, d);
}

/** Delivery, in days, as every page says it. */
export const DELIVERY = { min: 2, max: 5 };
/** The last day an order still arrives before 14 February: {max} days earlier. */
export const valentineBy = (year, max = DELIVERY.max) => new Date(year, 1, 14 - max);
/**
 * Where the Valentine's page stands on a day: 'before' that last day, 'late'
 * (it may arrive after the 14th) or 'after' (from the 15th: a couple gift, until
 * the new year). Written into the page as it is (Sell.astro): nothing from outside.
 */
export function valentine(now, max) {
  const y = now.getFullYear();
  if (now >= new Date(y, 1, 15)) return 'after';
  return now < new Date(y, 1, 14 - max) ? 'before' : 'late';
}
/** "less than 300": the next round fifty above a price. */
export const under = (price) => Math.floor(price / 50) * 50 + 50;

/** The reviews of a page: `page` in src/data/reviews.json is a page, a list of pages, or left out (every page). */
export const reviewsFor = (list, page) => list.filter((r) => r.name && r.text && (!r.page || [r.page].flat().includes(page)));
