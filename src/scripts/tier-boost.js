// The cart's tier bar (1 → 2 → 3 posters: {each} each + free delivery) and
// "Complete your set" (posters of the same category, one tap to add), in the
// cart drawer and on the checkout page (TierBar.astro, CompleteSet.astro). Every
// number comes from src/lib/tiers.js, that is priceCart and the Settings.
import * as cart from '../lib/cart.js';
import { state, T, lang, imgAt, storeOpen, nudgeClosed } from '../lib/store.js';
import { money, fill } from '../lib/format.js';
import { cartTier, tierMessage } from '../lib/tiers.js';
import { unitPrice } from '../lib/pricing.js';
import { track, trackCustom } from '../lib/track.js';

const SET_MAX = 6;
const STEPS_KEY = 'postry-tier-steps';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const strong = (s) => `<strong>${s}</strong>`;

/** The words for a tier message, amounts in bold. */
export function tierText(t) {
  const W = T.cart.tiers;
  const { key, vars } = tierMessage(t);
  if (key === 'iris') return esc(T.cart.freeIris);
  if (key === 'gift') return esc(T.cart.freeGift);
  return fill(esc(W[key] ?? ''), {
    n: String(vars.n ?? ''), pct: String(vars.pct ?? ''),
    each: vars.each !== undefined ? strong(money(vars.each, lang)) : '',
    x: vars.x !== undefined ? strong(money(vars.x, lang)) : '',
  });
}

/** Steps reached in this visit: each one is reported once (Pixel event TierStep). */
function reportSteps(step) {
  let seen = [];
  try { seen = JSON.parse(sessionStorage.getItem(STEPS_KEY) || '[]'); } catch {}
  const fresh = [1, 2, 3].filter((s) => s <= step && !seen.includes(s));
  if (!fresh.length) return;
  fresh.forEach((s) => trackCustom('TierStep', { step: s }));
  try { sessionStorage.setItem(STEPS_KEY, JSON.stringify([...seen, ...fresh])); } catch {}
}

/** Up to 6 posters for "Complete your set": the cart's categories first, never one already in it. */
export function setPicks(items, products, max = SET_MAX) {
  const inCart = new Set(items.filter((i) => i.type === 'catalog').map((i) => String(i.id)));
  const cats = new Set(items.filter((i) => i.type === 'catalog').map((i) => products.find((p) => p.id === String(i.id))?.category || i.category).filter(Boolean));
  const ok = (p) => p && p.image && !inCart.has(String(p.id));
  const same = products.filter((p) => ok(p) && cats.has(p.category));
  // Own designs only, or a small category: the shop's featured posters fill the row.
  const more = same.length >= 4 ? [] : products.filter((p) => ok(p) && !cats.has(p.category) && p.featured);
  return [...same, ...more].slice(0, max);
}

/**
 * Wires one TierBoost block. root: the element holding [data-tb] and [data-cs].
 * Returns render(), called by the page when its cart view changes.
 */
export function mountBoost(root) {
  const bar = root.querySelector('[data-tb]');
  const set = root.querySelector('[data-cs]');
  const W = T.cart.tiers;
  let last = null; // step shown last time: a higher one plays the unlock

  function paintBar(t) {
    bar.hidden = (t.posters === 0 && t.iris === 0) || (t.kind === 'gift' && !t.freeNow);
    if (bar.hidden) return;
    const msg = bar.querySelector('[data-tb-msg]');
    msg.innerHTML = tierText(t);
    bar.dataset.kind = t.kind;
    bar.querySelector('[data-tb-track]').hidden = t.posters === 0 || t.kind === 'gift';
    bar.querySelector('[data-tb-sub3]').innerHTML = fill(esc(t.free3 || t.freeNow ? W.step3 : W.step3NoFree), { each: money(t.each3, lang) });
    const lis = [...bar.querySelectorAll('[data-tb-step]')];
    lis.forEach((li) => li.classList.toggle('is-on', t.step >= Number(li.dataset.tbStep)));
    bar.querySelector('[data-tb-fill]').style.transform = `scaleX(${Math.max(0, t.step - 1) / 2})`;
    if (last !== null && t.step > last && !calm()) {
      lis.filter((li) => Number(li.dataset.tbStep) > last && Number(li.dataset.tbStep) <= t.step).forEach((li) => {
        li.classList.remove('is-up');
        void li.offsetWidth;
        li.classList.add('is-up');
      });
      msg.classList.remove('is-up');
      void msg.offsetWidth;
      msg.classList.add('is-up');
    }
    last = t.step;
  }

  function paintSet(items, t) {
    if (!set) return;
    const picks = t.posters >= 1 && t.posters <= 2 && t.kind !== 'gift' ? setPicks(items, state.products) : [];
    set.hidden = picks.length < 2;
    if (set.hidden) return;
    set.querySelector('[data-cs-lead]').innerHTML = fill(esc(t.free3 || t.freeNow ? W.setLead : W.setLeadNoFree), { each: strong(money(t.each3, lang)) });
    const size = t.size;
    const price = money(unitPrice(size, t.posters + 1, state.settings), lang);
    const row = set.querySelector('[data-cs-row]');
    const want = picks.map((p) => p.id).join(',');
    if (row.dataset.ids !== want || row.dataset.size !== size) {
      row.dataset.ids = want;
      row.dataset.size = size;
      row.innerHTML = picks.map((p) => {
        const name = p.name?.en || p.name?.fr || p.id;
        return `<li class="cs__it">
          <span class="cs__img"><img src="${esc(imgAt(p.image, 320))}" alt="" width="120" height="160" loading="lazy" decoding="async" /></span>
          <span class="cs__name" dir="auto">${esc(name)}</span>
          <button type="button" class="cs__add" data-cs-add="${esc(p.id)}" aria-label="${esc(fill(W.setAddA, { name, size: size.toUpperCase() }))}">+ ${esc(W.setAdd)} <span class="cs__sz">${size.toUpperCase()}</span></button>
        </li>`;
      }).join('');
    }
    row.querySelectorAll('[data-cs-add]').forEach((b) => { b.disabled = !storeOpen(); b.title = price; });
  }

  function render() {
    const items = cart.read();
    const t = cartTier(items, state.settings);
    paintBar(t);
    paintSet(items, t);
    if (t.step) reportSteps(t.step);
  }

  set?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cs-add]');
    if (!b) return;
    if (!storeOpen()) { nudgeClosed(); return; }
    const p = state.products.find((x) => String(x.id) === b.dataset.csAdd);
    if (!p) return;
    const items = cart.read();
    const t = cartTier(items, state.settings);
    b.disabled = true;
    b.textContent = `${W.setAdded} ✓`;
    cart.add({ type: 'catalog', id: p.id, size: t.size, qty: 1, name: p.name, image: p.image, category: p.category, orient: p.orient === 'landscape' ? 'landscape' : 'portrait' });
    track('AddToCart', { content_ids: [p.id], content_type: 'product', content_category: 'complete_set', value: unitPrice(t.size, t.posters + 1, state.settings) });
    trackCustom('CompleteSetAdd', { content_ids: [p.id], posters: t.posters + 1 });
  });

  return render;
}
