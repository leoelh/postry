/**
 * Postry pricing: the single source of the price rules.
 * The cart uses it in the browser; apps-script/Code.gs carries an exact copy
 * so the server recomputes every total itself (the client total is never trusted).
 *
 * Rules (values come from the Settings tab):
 *  - Catalog and "Your design" posters are priced per unit by how many such
 *    posters are in the cart: 1 -> *_price_1, 2 -> *_price_2, 3+ -> *_price_3plus.
 *  - A photo template counts as a poster everywhere. Its own unit price is, in
 *    this order: the template's price in the Templates tab (s.template_prices),
 *    template_price_a4 / template_price_a3, or (both empty or 0) the poster price.
 *  - From `discount_from` posters, `discount_percent` comes off the poster
 *    subtotal (rounded to the nearest dirham). Iris is never discounted.
 *  - Iris (A5) is priced by number of eyes: 1, 2, 3, 4, then +iris_extra_eye
 *    per eye beyond 4. Iris counts toward free delivery only (not the tiers).
 *  - Delivery is free from `free_delivery_from` prints (posters + Iris), or
 *    whenever the cart holds an Iris and `iris_free_delivery` is TRUE, or a
 *    photo gift and `template_free_delivery` is TRUE. Otherwise `delivery_fee`.
 */

const num = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const yes = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
const qtyOf = (item) => Math.max(1, Math.floor(num(item.qty, 1)));
export const isPoster = (item) => item?.type === 'catalog' || item?.type === 'design' || item?.type === 'template';

/** Tier suffix for a poster count: 1 -> "1", 2 -> "2", 3+ -> "3plus". */
export const tierKey = (count) => (count >= 3 ? '3plus' : count === 2 ? '2' : '1');

/** Unit price of one A4/A3 poster when the cart holds `count` posters. */
export const unitPrice = (size, count, s) =>
  num(s[`${size === 'a3' ? 'a3' : 'a4'}_price_${tierKey(Math.max(1, count))}`]);

/** Unit price of one photo template when the cart holds `count` posters. */
export const templatePrice = (id, size, count, s) => {
  const z = size === 'a3' ? 'a3' : 'a4';
  return num(((s.template_prices || {})[id] || {})[z]) || num(s[`template_price_${z}`]) || unitPrice(z, count, s);
};

/** A photo gift with its own price: it costs the same however many posters are in the cart. */
export const hasOwnPrice = (item, s) => item?.type === 'template'
  && templatePrice(item.id, item.size, 1, { ...s, a4_price_1: 0, a3_price_1: 0 }) > 0;

/** Price of one Iris print with `eyes` eyes. */
export const irisPrice = (eyes, s) => {
  const e = Math.max(1, Math.floor(num(eyes, 1)));
  if (e === 1) return num(s.iris_price_1);
  if (e === 2) return num(s.iris_price_2);
  if (e === 3) return num(s.iris_price_3);
  return num(s.iris_price_4plus) + (e - 4) * num(s.iris_extra_eye);
};

/**
 * Price a cart.
 * @param {Array<{type:'catalog'|'design'|'template'|'iris', id?:string, size?:'a4'|'a3', eyes?:number, qty?:number}>} items
 * @param {object} s Settings (numbers or numeric strings)
 */
export function priceCart(items, s) {
  const list = Array.isArray(items) ? items : [];
  const posterCount = list.filter(isPoster).reduce((n, i) => n + qtyOf(i), 0);
  const irisCount = list.filter((i) => i.type === 'iris').reduce((n, i) => n + qtyOf(i), 0);

  const lines = list.map((i) => {
    const unit = i.type === 'iris' ? irisPrice(i.eyes, s)
      : i.type === 'template' ? templatePrice(i.id, i.size, posterCount, s)
      : unitPrice(i.size, posterCount, s);
    return { ...i, qty: qtyOf(i), unit, total: unit * qtyOf(i) };
  });

  const posterSubtotal = lines.filter(isPoster).reduce((n, l) => n + l.total, 0);
  const irisSubtotal = lines.filter((l) => l.type === 'iris').reduce((n, l) => n + l.total, 0);
  const subtotal = posterSubtotal + irisSubtotal;

  const discountFrom = num(s.discount_from);
  const discountPct = num(s.discount_percent);
  const discount =
    discountFrom > 0 && posterCount >= discountFrom ? Math.round((posterSubtotal * discountPct) / 100) : 0;

  const freeFrom = num(s.free_delivery_from);
  const freeByCount = freeFrom > 0 && posterCount + irisCount >= freeFrom;
  const freeByIris = irisCount > 0 && yes(s.iris_free_delivery);
  const freeByGift = yes(s.template_free_delivery) && list.some((i) => i.type === 'template');
  const freeDelivery = freeByCount || freeByIris || freeByGift;
  const delivery = list.length === 0 || freeDelivery ? 0 : num(s.delivery_fee);

  return {
    lines,
    posterCount,
    irisCount,
    subtotal,
    discount,
    delivery,
    freeDelivery,
    total: subtotal - discount + delivery,
    nudge: nudgeFor(posterCount, irisCount, freeDelivery, s),
  };
}

/**
 * What adding posters would unlock next, for the cart's encouragement line.
 * kind: 'tier' (cheaper unit price, maybe free delivery), 'discount', 'best', or null.
 */
function nudgeFor(posterCount, irisCount, freeNow, s) {
  if (posterCount === 0) return null;
  const freeFrom = num(s.free_delivery_from);
  const discountFrom = num(s.discount_from);
  const pct = num(s.discount_percent);
  if (posterCount < 3) {
    const next = posterCount + 1;
    return {
      kind: 'tier',
      add: 1,
      a4: unitPrice('a4', next, s),
      a3: unitPrice('a3', next, s),
      unlocksFree: !freeNow && freeFrom > 0 && next + irisCount >= freeFrom,
    };
  }
  if (discountFrom > 0 && posterCount < discountFrom) {
    return { kind: 'discount', add: discountFrom - posterCount, pct };
  }
  return { kind: 'best', pct: discountFrom > 0 ? pct : 0 };
}
