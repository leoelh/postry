// How far the visitors of the photo gift ad pages get, from the page to the
// order. The ad pixels hear the same steps; the shop's own count goes to the
// sheet's "Landing pages" tab (Code.gs, step_), for Admin ▸ Analytics.
// Counts only: which page, version and language. Nothing about the visitor.
import { tell } from './api.js';
import { trackCustom } from './track.js';

export const STEPS = ['lp_view', 'template_click', 'editor_open', 'photos_added', 'add_to_cart', 'checkout_start', 'order_placed'];
// These already reach the pixels as ViewContent, AddToCart, InitiateCheckout and Purchase (src/lib/track.js).
const STANDARD = ['lp_view', 'add_to_cart', 'checkout_start', 'order_placed'];
const KEY = 'postry-steps';

const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (s) => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

/** A visit starts on an ad page: the later steps count for this page and version. */
export function startSteps({ lp, v, lang }) {
  const s = read();
  if (!s || s.lp !== lp || s.v !== v || s.lang !== lang) { flush(); write({ lp, v, lang, done: [], wait: [] }); }
}

/** The step just reached. Each one counts once per visit. `data` goes to the pixels only. */
export function step(name, data = {}) {
  const s = read();
  if (!s || !STEPS.includes(name) || s.done.includes(name)) return;
  s.done.push(name);
  s.wait.push(name);
  write(s);
  if (!STANDARD.includes(name)) trackCustom(name, { content_name: s.lp, content_category: `v=${s.v}`, ...data });
  // Together, a little later or when the page is left: one request instead of several.
  clearTimeout(step.t);
  step.t = setTimeout(flush, 8000);
}

export function flush() {
  const s = read();
  if (!s?.wait.length) return;
  // The owner trying the page before it opens is not a visitor.
  let preview = false;
  try { preview = sessionStorage.getItem('postry-gift-preview') === '1'; } catch {}
  if (!preview) tell({ action: 'step', lp: s.lp, v: s.v, lang: s.lang, steps: s.wait });
  s.wait = [];
  write(s);
}

if (typeof document !== 'undefined') {
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
}
