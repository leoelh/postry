// Frame sizes and orientation, shared by the shop pages and the order.
// The outside size of each frame comes from Settings (a4_frame_cm, a3_frame_cm,
// written short side first, e.g. "23 × 30"); apps-script/Code.gs carries the
// same rules (frameCm_) so the Orders sheet says the same thing.
//
// Orientation values are 'portrait' (vertical) and 'landscape' (horizontal).

// Iris: one size, A5 (confirmed by the owner, December 2026). The words
// "A5" are in the i18n files; the measures are only here.
const IRIS = [14.8, 21];

/** "14,8 × 21" ("14.8 × 21" in English); `land`: hung sideways. */
export function irisCm(lang, land = false) {
  const [a, b] = IRIS.map((n) => String(n).replace('.', lang === 'fr' ? ',' : '.'));
  return land ? `${b} × ${a}` : `${a} × ${b}`;
}

/** `sizes` of a picture on a product card: the A4 frame of .pcs (global.css). */
export const CARD_SIZES = '(min-width: 82rem) 248px, (min-width: 64rem) 20vw, (min-width: 48rem) 27vw, 38vw';

const FALLBACK = { a4: '23 × 30', a3: '30 × 40' };

/** 'Horizontal', 'horizontale', 'paysage', 'landscape', 'أفقي', 'H' -> 'landscape'; anything else -> 'portrait'. */
export const toOrient = (v) => (/^\s*(h|land|pay|أفق)/i.test(String(v ?? '')) ? 'landscape' : 'portrait');

/**
 * "23 × 30" for a vertical A4, "30 × 23" for a horizontal one.
 * @param {'a4'|'a3'} size
 * @param {'portrait'|'landscape'} orient
 * @param {object} settings  the Settings tab (a4_frame_cm, a3_frame_cm)
 */
export function frameCm(size, orient, settings = {}) {
  const key = size === 'a3' ? 'a3' : 'a4';
  const raw = String(settings[`${key}_frame_cm`] ?? '').trim() || FALLBACK[key];
  const nums = raw.match(/\d+(?:[.,]\d+)?/g) || [];
  if (nums.length < 2) return raw;
  const n = (s) => Number(s.replace(',', '.'));
  const [short, long] = n(nums[0]) <= n(nums[1]) ? [nums[0], nums[1]] : [nums[1], nums[0]];
  return orient === 'landscape' ? `${long} × ${short}` : `${short} × ${long}`;
}

/**
 * The size line shown under a poster, from the cart strings (T.cart):
 * "A4 · 23 × 30 cm · vertical" (+ " · white margin" when chosen). `withOrient` false drops the orientation.
 */
export function sizeLine(item, settings, C, { withOrient = true } = {}) {
  const size = item.size === 'a3' ? 'a3' : 'a4';
  const orient = item.orient === 'landscape' ? 'landscape' : 'portrait';
  // LRI…PDI (\u2066…\u2069) keep "23 × 30" in reading order inside Arabic (right-to-left) text.
  const parts = [size.toUpperCase(), `\u2066${frameCm(size, orient, settings)}\u2069 ${C?.cm ?? 'cm'}`];
  if (withOrient) parts.push(C?.orient?.[orient] ?? (orient === 'landscape' ? 'horizontal' : 'vertical'));
  if (item.mat) parts.push(C?.mat ?? 'white margin');
  else if (item.type === 'design') parts.push(C?.edge ?? 'edge to edge'); // a customer's photo always says its finish
  return parts.join(' · ');
}
