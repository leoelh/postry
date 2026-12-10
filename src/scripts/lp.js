// Behaviour shared by the ad landing pages (/lp/*, /ar/lp-*): adding posters and
// sets, swaps, tabs, live prices, bottom bar.
import * as cart from '../lib/cart.js';
import { unitPrice, priceCart } from '../lib/pricing.js';
import { state, lang, findProduct, productName, paintPoster, storeOpen } from '../lib/store.js';
import { money, fill, plural } from '../lib/format.js';
import { track } from '../lib/track.js';
import { bundle, toFree, nextSwap } from '../lib/lp.js';

const root = document.querySelector('[data-lp]');
const UI = JSON.parse(document.getElementById('lp-ui').textContent);
const $$ = (sel, el = root) => [...el.querySelectorAll(sel)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const info = window.postryLp;

// ---------- Adding ----------
const posters = () => priceCart(cart.read(), state.settings).posterCount;
const line = (p, size) => ({ type: 'catalog', id: p.id, size, qty: 1, name: p.name, image: p.image, category: p.category, orient: p.orient });

function addAll(ids, size) {
  const list = ids.map(findProduct).filter(Boolean);
  if (!list.length || !storeOpen()) return false;
  list.forEach((p) => cart.add(line(p, size)));
  track('AddToCart', {
    content_ids: list.map((p) => p.id), content_type: 'product', num_items: list.length,
    value: unitPrice(size, posters(), state.settings) * list.length,
  });
  return true;
}

// ---------- Sets ----------
const poolOf = (set) => set.dataset.lpSet.split(',').filter((id) => id && findProduct(id));
const slots = (set) => $$('[data-lp-slot]', set);
const wallOf = (set) => slots(set).map((s) => s.dataset.lpSlot);

function fillSlot(slot, p) {
  slot.dataset.lpSlot = p.id;
  const name = productName(p);
  slot.querySelector('[data-name]').textContent = name;
  slot.querySelector('.frame').classList.toggle('frame--land', p.orient === 'landscape');
  paintPoster(slot.querySelector('img'), p);
  slot.querySelector('[data-lp-view]').setAttribute('aria-label', fill(UI.view, { name }));
  slot.querySelector('[data-lp-swap]').setAttribute('aria-label', fill(UI.swapA, { name }));
}
const sizeOf = (set) => set.querySelector('[data-lp-setsize][aria-pressed="true"]').dataset.lpSetsize;
function setSize(set, size) {
  $$('[data-lp-setsize]', set).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lpSetsize === size)));
  paintSet(set);
}
function paintSet(set) {
  const r = bundle(3, sizeOf(set), state.settings);
  set.querySelector('[data-set-total]').textContent = money(r.free ? r.total : r.total - r.delivery, lang);
  set.querySelector('[data-set-ship]').textContent = r.free ? UI.setShipFree : fill(UI.setShip, { fee: money(r.delivery, lang) });
  const pool = poolOf(set);
  $$('[data-lp-swap]', set).forEach((b) => (b.hidden = pool.length <= 3));
}
/** A poster switched off in the sheet leaves its set; a set that can't hold three is hidden. */
function checkSet(set) {
  const pool = poolOf(set);
  if (pool.length < 3) { set.hidden = true; return; }
  slots(set).forEach((s) => { if (!findProduct(s.dataset.lpSlot)) fillSlot(s, findProduct(nextSwap(pool, wallOf(set), s.dataset.lpSlot))); });
  paintSet(set);
}

// ---------- Hero (fan) ----------
/** A hero poster switched off in the sheet gives way to the next one of its collection;
 *  with none left its frame is emptied. The frames keep their size: nothing moves. */
function checkHero(box) {
  const ids = box.dataset.lpHero.split(',');
  if (ids.every((id) => !id || findProduct(id))) return;
  const pool = $$('[data-lp-pick] [data-lp-card]').map((li) => findProduct(li.dataset.lpCard)).filter((p) => p && p.orient !== 'landscape');
  $$('.frame', box).forEach((frame, i) => {
    if (!ids[i] || findProduct(ids[i])) return;
    const p = pool.find((x) => !ids.includes(x.id));
    frame.style.visibility = p ? '' : 'hidden';
    ids[i] = p ? p.id : '';
    if (!p) return;
    const img = frame.querySelector('img');
    img.alt = productName(p);
    paintPoster(img, p);
  });
  box.dataset.lpHero = ids.join(',');
}

// ---------- Clicks ----------
root.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const card = t.closest('[data-lp-card]');
  const set = t.closest('[data-lp-set]');
  const slot = t.closest('[data-lp-slot]');
  if (t.dataset.lpAdd && card) addAll([card.dataset.lpCard], t.dataset.lpAdd);
  else if (t.hasAttribute('data-lp-view')) document.dispatchEvent(new CustomEvent('pw:open', { detail: { id: (slot ?? card).dataset[slot ? 'lpSlot' : 'lpCard'] } }));
  else if (t.hasAttribute('data-lp-swap')) {
    const p = findProduct(nextSwap(poolOf(set), wallOf(set), slot.dataset.lpSlot));
    if (!p) return;
    fillSlot(slot, p);
    if (!calm) slot.querySelector('.frame').animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  } else if (t.dataset.lpSetsize) setSize(set, t.dataset.lpSetsize);
  else if (t.hasAttribute('data-lp-addset')) {
    if (!addAll(wallOf(set), sizeOf(set))) return;
    const l = t.querySelector('[data-l]');
    t.dataset.label ??= l.innerHTML;
    l.textContent = t.dataset.done;
    clearTimeout(t.timer);
    t.timer = setTimeout(() => (l.innerHTML = t.dataset.label), 1800);
  } else if (t.hasAttribute('data-lp-more')) {
    $$('[data-extra]', t.closest('section')).forEach((li) => { if (findProduct(li.dataset.lpCard)) li.hidden = false; li.removeAttribute('data-extra'); });
    t.hidden = true;
  }
});

// ---------- Tabs (gift) ----------
const tabs = $$('[role="tab"]');
function showTab(tab, focus) {
  tabs.forEach((b) => {
    const on = b === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    document.getElementById(b.getAttribute('aria-controls')).hidden = !on;
  });
  if (focus) tab.focus();
}
tabs.forEach((b, i) => {
  b.addEventListener('click', () => showTab(b));
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    showTab(tabs[(i + (document.dir === 'rtl' ? -step : step) + tabs.length) % tabs.length], true);
  });
});

// ---------- Live figures ----------
function paintFigures() {
  const s = state.settings;
  // Thresholds, also in the bottom bar (outside the page's own sections).
  document.querySelectorAll('[data-set]').forEach((n) => { const v = s[n.dataset.set]; if (v !== undefined && v !== '') n.textContent = String(v); });
  document.querySelectorAll('[data-lp-phone]').forEach((n) => (n.textContent = String(s.whatsapp ?? '').replace(/^\+?212/, '0')));
  const adv = Number(s.advance_amount) > 0;
  $$('[data-lp-adv]').forEach((n) => (n.hidden = !adv));
  $$('[data-lp-cod]').forEach((n) => (n.hidden = adv));
}

const inCart = () => cart.read().filter((i) => i.type === 'catalog').reduce((m, i) => m.set(`${i.id}:${i.size}`, (m.get(`${i.id}:${i.size}`) || 0) + i.qty), new Map());
function paintCards() {
  const n = inCart();
  $$('[data-lp-card]').forEach((li) => {
    $$('[data-lp-add]', li).forEach((b) => {
      const q = n.get(`${li.dataset.lpCard}:${b.dataset.lpAdd}`) || 0;
      b.classList.toggle('is-in', q > 0);
      const c = b.querySelector('[data-n]');
      c.hidden = !q;
      c.textContent = q;
    });
  });
}

// ---------- Bottom bar ----------
const bar = document.querySelector('[data-lp-bar]');
const barText = bar.querySelector('[data-bar-text]');
const idleHtml = barText.innerHTML;
const cta = bar.querySelector('[data-bar-cta]');
let atHero = true, atOrder = false;
function paintBar() {
  const items = cart.read();
  if (!items.length) {
    if (cta.getAttribute('href') !== '#pick') barText.innerHTML = idleHtml;
    cta.href = '#pick';
    bar.querySelector('[data-bar-label]').textContent = cta.dataset.idle;
  } else {
    const r = priceCart(items, state.settings);
    const left = toFree(items, state.settings);
    barText.textContent = [plural(UI.bar.count, cart.count(items), lang), left ? plural(UI.bar.left, left, lang) : r.freeDelivery ? UI.bar.free : ''].filter(Boolean).join(' · ');
    cta.href = '#order';
    bar.querySelector('[data-bar-label]').textContent = fill(UI.bar.go, { total: money(r.total, lang) });
  }
  const on = !atOrder && (!atHero || items.length > 0);
  bar.classList.toggle('is-on', on);
  bar.setAttribute('aria-hidden', String(!on));
  bar.inert = !on;
}
const heroCta = root.querySelector('[data-hero-cta]');
if (heroCta) new IntersectionObserver(([e]) => { atHero = e.isIntersecting; paintBar(); }).observe(heroCta);
new IntersectionObserver(([e]) => { atOrder = e.isIntersecting; paintBar(); }, { rootMargin: '0px 0px -25% 0px' }).observe(document.getElementById('order'));

// ---------- Wiring ----------
function onStore() {
  $$('[data-lp-card]').forEach((li) => { if (!findProduct(li.dataset.lpCard)) li.hidden = true; });
  $$('[data-lp-set]').forEach(checkSet);
  $$('[data-lp-hero]').forEach(checkHero);
  paintFigures();
  paintBar();
}
document.addEventListener('store:update', onStore);
document.addEventListener('cart:change', () => { paintCards(); paintBar(); });
onStore();
paintCards();

// ---------- Ad pixels ----------
track('ViewContent', { content_name: ['lp', info.lp, info.c].filter(Boolean).join('-'), content_category: `v=${info.v}`, content_type: 'product_group' });
// Checkout starts when the form is touched with something in the cart (counted once per page: src/lib/track.js).
document.querySelector('[data-form]').addEventListener('focusin', () => {
  const items = cart.read();
  if (items.length) track('InitiateCheckout', { value: priceCart(items, state.settings).total, num_items: cart.count(items) });
});
