// The photo gift ad pages (src/views/lp/PhotoGift.astro). The bottom bar, the
// questions and the cart are those of every ad page (lp.js).
import LIST from '../data/templates.json';
import * as cart from '../lib/cart.js';
import { state, lang, giftTemplates } from '../lib/store.js';
import { giftsShown } from '../lib/gift-open.js';
import { templatePrice } from '../lib/pricing.js';
import { money, fill } from '../lib/format.js';
import { getSource, noteTemplate } from '../lib/source.js';
import { startSteps, step } from '../lib/steps.js';
import { backgroundVideo } from '../lib/video.js';

const K = JSON.parse(document.getElementById('ph-t').textContent);
const info = window.postryLp;
const $$ = (sel) => [...document.querySelectorAll(sel)];
const order = document.getElementById('order');
const last = document.querySelector('[data-final]');
const cards = $$('[data-design]');

// ---------- What is on, and from which price ----------
function paint() {
  document.querySelector('[data-photo-lp]').toggleAttribute('data-open', giftsShown(state.settings));
  const on = new Set(giftTemplates(LIST).map((t) => t.id));
  cards.forEach((li) => (li.hidden = !on.has(li.dataset.design)));
  const ids = K.ids.filter((id) => on.has(id));
  const price = money(Math.min(...(ids.length ? ids : K.ids).map((id) => templatePrice(id, 'a4', 1, state.settings))), lang);
  $$('[data-ph-from]').forEach((b) => (b.textContent = price));
  const cta = document.querySelector('[data-bar-cta]');
  cta.dataset.idle = fill(K.bar, { cta: K.cta, price });
  if (!cart.read().length) cta.querySelector('[data-bar-label]').textContent = cta.dataset.idle;
}
document.addEventListener('store:update', paint);
paint();

// ---------- The order form takes the place of the last button once there is something to order ----------
function paintOrder() {
  const some = cart.read().length > 0;
  // An order just sent empties the cart: the form stays until the thank-you page opens.
  if (!some && order.querySelector('[data-form]')?.matches(':focus-within')) return;
  order.hidden = !some;
  last.hidden = some;
}
document.addEventListener('cart:change', paintOrder);
paintOrder();

// ---------- Coming back from the editor: to the order form, or to the design that was tapped ----------
const AT = 'postry-lp-at';
/** Puts `el` at `top` on the screen, at once, and keeps it there while the page still settles (fonts, live prices). */
function holdAt(el, top = 32) { // 32: its title just under the header
  if (!el || el.hidden) return;
  history.scrollRestoration = 'manual'; // from here on it is ours
  document.querySelectorAll('.lpx > section').forEach((x) => x.classList.add('is-set')); // laid out in full (LpShell)
  const put = () => scrollTo({ top: scrollY + el.getBoundingClientRect().top - top, behavior: 'instant' });
  const stop = () => { clearInterval(again); ends.forEach((e) => removeEventListener(e, stop)); };
  const ends = ['pointerdown', 'touchstart', 'wheel', 'keydown'];
  ends.forEach((e) => addEventListener(e, stop, { passive: true }));
  const again = setInterval(put, 100);
  setTimeout(stop, 3000);
  put();
}
const came = performance.getEntriesByType('navigation')[0]?.type;
if (location.hash === '#order') holdAt(order);
else if (came === 'back_forward' || location.hash.startsWith('#t-')) {
  let at = null;
  try { at = JSON.parse(sessionStorage.getItem(AT) || 'null'); } catch {}
  if (at?.path === location.pathname) holdAt(document.getElementById(`t-${at.id}`), at.top);
}

// ---------- Visits, and the design in the WhatsApp message ----------
function nameDesign() {
  const s = getSource();
  const li = s.lp === info.lp && cards.find((x) => x.dataset.design === s.template);
  if (!li) return;
  const text = fill(K.waModel, { name: li.dataset.name, page: K.page });
  $$('[data-wa-link]').forEach((a) => {
    a.dataset.waText = text;
    a.href = `https://wa.me/${state.settings.whatsapp}?text=${encodeURIComponent(text)}`;
  });
}
startSteps({ lp: info.lp, v: info.v, lang });
step('lp_view');
document.addEventListener('click', (e) => {
  const li = e.target.closest?.('[data-design]');
  if (!li) return;
  try { sessionStorage.setItem(AT, JSON.stringify({ path: location.pathname, id: li.dataset.design, top: li.getBoundingClientRect().top })); } catch {}
  noteTemplate(li.dataset.design);
  step('template_click', { template: li.dataset.design });
}, true);
nameDesign();
// Back from the editor, the page still in the phone's memory: the cart may have changed.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  document.dispatchEvent(new CustomEvent('cart:change', { detail: { items: cart.read() } }));
  nameDesign();
});

// ---------- The editor, filmed ----------
backgroundVideo(document.querySelector('[data-demo]'), document.querySelector('[data-demo-btn]'));
