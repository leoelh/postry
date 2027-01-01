// Behaviour shared by the ad landing pages (/lp/*, /ar/lp-*): adding posters,
// the ways into the picker, tabs, live prices, bottom bar. The packs are in
// lp-packs.js, the window with every design in lp-picker.js.
import * as cart from '../lib/cart.js';
import { unitPrice, priceCart } from '../lib/pricing.js';
import { state, lang, findProduct, productName, paintPoster, storeOpen, nudgeClosed } from '../lib/store.js';
import { money, fill, plural } from '../lib/format.js';
import { track, lpName } from '../lib/track.js';
import { toFree, searchable, packPrice, packSizes, offerPrice } from '../lib/lp.js';
import { withQuery } from '../lib/keep-query.js';
import { PACK_N } from '../lib/tiers.js';
import { openPicker, refreshPicker } from './lp-picker.js';
import { builder, setBuilder, setTheme, photosToBuilder, checkPacks } from './lp-packs.js';

const root = document.querySelector('[data-lp]');
const UI = JSON.parse(document.getElementById('lp-ui').textContent);
const $$ = (sel, el = root) => [...el.querySelectorAll(sel)];
const info = window.postryLp;

// ---------- Laying out the page, one section at a time ----------
// Sections wait off screen (LpShell.astro). Once the page is up they are laid out
// one by one while the phone has nothing else to do, so every height is exact.
const waiting = $$(':scope > section:nth-of-type(n + 2)');
const idle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 120));
function settleNext() {
  const el = waiting.shift();
  if (!el) return;
  el.classList.add('is-set');
  idle(settleNext);
}
/** All of them now: before jumping to a place on the page. */
const settle = () => waiting.splice(0).forEach((el) => el.classList.add('is-set'));
document.addEventListener('click', (e) => { if (e.target.closest?.('a[href^="#"]')) settle(); }, true);
const whenUp = () => document.fonts.ready.then(() => idle(settleNext));
if (location.hash) settle();
else if (document.readyState === 'complete') whenUp();
else addEventListener('load', whenUp, { once: true });

// ---------- Adding ----------
const posters = () => priceCart(cart.read(), state.settings).posterCount;
const line = (p, size) => ({ type: 'catalog', id: p.id, size, qty: 1, name: p.name, image: p.image, category: p.category, orient: p.orient });

function addAll(ids, size) {
  const list = ids.map(findProduct).filter(Boolean);
  if (!storeOpen()) { nudgeClosed(); return false; }
  if (!list.length) return false;
  list.forEach((p) => cart.add(line(p, size)));
  track('AddToCart', {
    content_ids: list.map((p) => p.id), content_type: 'product', num_items: list.length,
    value: unitPrice(size, posters(), state.settings) * list.length,
  });
  return true;
}

// ---------- Hero (fan) ----------
/** A hero poster switched off in the sheet gives way to the next one of its collection;
 *  with none left its frame is emptied. The frames keep their size: nothing moves. */
function checkHero(box) {
  const ids = box.dataset.lpHero.split(',');
  if (ids.every((id) => !id || findProduct(id))) return;
  const pool = $$('[data-lp-pick] [data-lp-card]').map((li) => findProduct(li.dataset.lpCard)).filter((p) => p && p.orient !== 'landscape');
  $$('.fr', box).forEach((frame, i) => {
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

// ---------- Every design, in one tap ----------
const goTo = (el) => { settle(); el?.scrollIntoView({ behavior: 'smooth' }); };
const order = document.getElementById('order'); // not on every page: the form may be in the cart (LpShell `sheet`)
const toOrder = () => (order ? goTo(order) : document.dispatchEvent(new CustomEvent('cart:open', { detail: { form: true } })));
const toBuilder = () => goTo(builder?.el);
const ownPhotos = (files) => { settle(); photosToBuilder(files); };
/** Free delivery, and from 3 posters the offer: "offer applied ✓ free delivery" (more can always be added). */
const offerText = (r) => (r.posterCount >= PACK_N ? (r.freeDelivery ? UI.bar.applied : UI.bar.appliedPrice) : r.freeDelivery ? UI.bar.free : '');
function browse(cat = '') {
  openPicker({
    title: UI.pick.title,
    cat,
    count: (id) => cart.read().reduce((n, i) => n + (i.type === 'catalog' && String(i.id) === id ? i.qty : 0), 0),
    sum: () => {
      const items = cart.read();
      if (!items.length) return UI.pick.hint;
      const left = toFree(items, state.settings);
      const r = priceCart(items, state.settings);
      return [money(r.total, lang), left ? plural(UI.bar.left, left, lang) : offerText(r)].filter(Boolean).join(' · ');
    },
    onPick: (p, size) => addAll([p.id], size),
    onFiles: (files) => ownPhotos(files),
    go: () => (cart.read().length ? toOrder() : toBuilder()),
  });
}
document.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-lp-file]')) return;
  const files = [...e.target.files];
  e.target.value = '';
  ownPhotos(files);
});

// ---------- Clicks ----------
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-lp-open]');
  if (open) browse(open.dataset.lpOpen);
});
document.addEventListener('lp:browse', () => browse()); // "Add another poster" in the cart (tier-boost.js)
root.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const card = t.closest('[data-lp-card]');
  if (t.dataset.lpAdd && card) addAll([card.dataset.lpCard], t.dataset.lpAdd);
  else if (t.hasAttribute('data-lp-view')) document.dispatchEvent(new CustomEvent('pw:open', { detail: { id: card.dataset.lpCard } }));
  else if (t.dataset.setPack) { // "6 frames", "A family: 4 photos": sets the builder up and goes to it
    const [n, mode] = t.dataset.setPack.split(':');
    setBuilder({ n: Number(n), mode: mode || ladderSize });
    $$('[data-lp-pack-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
    toBuilder();
  } else if (t.dataset.eyes) { // "2 eyes": sets the Iris builder up and goes to its photos (4 or more: to the exact number)
    const n = Number(t.dataset.eyes);
    settle();
    document.dispatchEvent(new CustomEvent('iris:set', { detail: n < 4 ? { eyes: n, step: 2 } : { eyes: Math.max(n, irisEyes()), step: 1 } }));
  } else if (t.dataset.ladderSize) { ladderSize = t.dataset.ladderSize; paintLadder(); }
  else if (t.hasAttribute('data-lp-more')) {
    $$('[data-extra]', t.closest('section')).forEach((li) => { if (findProduct(li.dataset.lpCard)) li.hidden = false; li.removeAttribute('data-extra'); });
    t.hidden = true;
  }
});

// ---------- Number of eyes (iris) ----------
const irisEyes = () => Number(document.getElementById('creer')?.dataset.eyes) || 1;
const paintEyes = () => $$('button[data-eyes]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.eyes) === Math.min(4, irisEyes()))));
document.addEventListener('iris:eyes', paintEyes);
paintEyes();

// ---------- Price ladder (/lp/pack) ----------
let ladderSize = 'a4';
function paintLadder() {
  $$('[data-ladder-size]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ladderSize === ladderSize)));
  $$('[data-ladder]').forEach((row) => {
    const r = packPrice(packSizes(Number(row.dataset.ladder), ladderSize), state.settings);
    row.querySelector('[data-ld-each]').textContent = money(r.each, lang);
    row.querySelector('[data-ld-total]').textContent = money(r.goods, lang);
    row.querySelector('[data-ld-ship]').textContent = r.free ? UI.setShipFree : fill(UI.setShip, { fee: money(r.delivery, lang) });
  });
}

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
  // Tabs that are the page's ?v= (iris): the address follows, so a change of language keeps the tab.
  if (tab.dataset.v) {
    history.replaceState(history.state, '', withQuery(`?v=${tab.dataset.v}`, location.search) + location.hash);
  }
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

// Prices on the gift cards (LpPrice.astro).
function paintOffers() {
  $$('[data-offer]').forEach((el) => {
    const r = offerPrice(el.dataset.offer, state.settings);
    el.querySelector('[data-of-price]').textContent = money(r.goods, lang);
    const ship = el.querySelector('[data-of-ship]');
    if (ship) ship.textContent = r.free ? UI.setShipFree : fill(UI.setShip, { fee: money(r.delivery, lang) });
  });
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
const barText = bar?.querySelector('[data-bar-text]');
const idleHtml = barText?.innerHTML;
const cta = bar?.querySelector('[data-bar-cta]');
let atHero = true, atOrder = false, atWork = false;
function paintBar() {
  if (!bar) return; // the shop's own bar (OrderBar.astro)
  const items = cart.read();
  if (!items.length) {
    if (cta.getAttribute('href') !== '#pick') barText.innerHTML = idleHtml;
    cta.href = '#pick';
    bar.querySelector('[data-bar-label]').textContent = cta.dataset.idle;
  } else {
    const r = priceCart(items, state.settings);
    const left = toFree(items, state.settings);
    barText.textContent = [plural(UI.bar.count, cart.count(items), lang), left ? plural(UI.bar.left, left, lang) : offerText(r)].filter(Boolean).join(' · ');
    cta.href = '#order';
    bar.querySelector('[data-bar-label]').textContent = fill(UI.bar.go, { total: money(r.total, lang) });
  }
  const on = !atOrder && (items.length > 0 || (!atHero && !atWork));
  bar.classList.toggle('is-on', on);
  bar.setAttribute('aria-hidden', String(!on));
  bar.inert = !on;
}
const heroCtas = $$('[data-hero-cta]');
if (heroCtas.length) {
  const seen = new Set();
  const io = new IntersectionObserver((list) => {
    list.forEach((e) => seen[e.isIntersecting ? 'add' : 'delete'](e.target));
    atHero = seen.size > 0;
    paintBar();
  });
  heroCtas.forEach((b) => io.observe(b)); // one per tab on the iris page
}
// Someone busy in the Iris builder does not need a button that leads back to it, and
// at the very bottom of the photo gift pages it would cover the way to the shop.
const work = $$('[data-bar-off]');
if (work.length) {
  const seen = new Set();
  const io = new IntersectionObserver((list) => {
    list.forEach((e) => seen[e.isIntersecting ? 'add' : 'delete'](e.target));
    atWork = seen.size > 0;
    paintBar();
  }, { rootMargin: '-30% 0px' });
  work.forEach((el) => io.observe(el));
}
if (order) new IntersectionObserver(([e]) => { atOrder = e.isIntersecting; paintBar(); }, { rootMargin: '0px 0px -25% 0px' }).observe(order);

// ---------- Wiring ----------
function onStore() {
  $$('[data-lp-card]').forEach((li) => { if (!findProduct(li.dataset.lpCard)) li.hidden = true; });
  checkPacks();
  paintLadder();
  paintOffers();
  refreshPicker();
  const total = searchable(state.products).length;
  document.querySelectorAll('[data-lp-total]').forEach((n) => (n.textContent = String(total)));
  $$('[data-lp-hero]').forEach(checkHero);
  paintFigures();
  paintBar();
}
document.addEventListener('store:update', onStore);
document.addEventListener('cart:change', () => { paintCards(); paintBar(); refreshPicker(); });
// The fan page's collection is also the theme its pack starts with.
if (info.c && info.c !== 'fav' && builder) {
  const b = builder.el.querySelector(`[data-pk-theme][data-k="${info.c}"]`);
  if (b) {
    $$('[data-pk-theme]', builder.el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    setTheme(builder, b.dataset.pkTheme.split(',').filter(Boolean));
  }
}
onStore();
paintCards();

// ---------- Ad pixels ----------
track('ViewContent', { content_name: lpName(info), ...(info.v ? { content_category: `v=${info.v}` } : {}), content_type: 'product_group' });
// Checkout starts when the form is touched with something in the cart (counted once per page: src/lib/track.js).
document.querySelector('[data-form]').addEventListener('focusin', () => {
  const items = cart.read();
  if (items.length) track('InitiateCheckout', { value: priceCart(items, state.settings).total, num_items: cart.count(items) });
});
