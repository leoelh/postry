// The cart's tier bar (1 → 2 → 3 posters: {each} each + free delivery) and
// "Complete your set" (posters of the same category, one tap to add), in the
// (three posters are a price, never a limit: past them both keep offering more)
// cart drawer and on the checkout page (TierBar.astro, CompleteSet.astro). Every
// number comes from src/lib/tiers.js, that is priceCart and the Settings.
import * as cart from '../lib/cart.js';
import { state, T, lang, imgAt, storeOpen, nudgeClosed } from '../lib/store.js';
import { money, fill, plural } from '../lib/format.js';
import { cartTier, tierMessage, PACK_N } from '../lib/tiers.js';
import { unitPrice } from '../lib/pricing.js';
import { track, trackCustom } from '../lib/track.js';
import { closeAround } from './panel.js';

const SET_MAX = 6;
const STEPS_KEY = 'postry-tier-steps';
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
    a4: strong(money(vars.a4, lang)), a3: strong(money(vars.a3, lang)),
  });
}

/**
 * The green bar: how many posters, what is missing, how far (in %).
 * "2 affiches · Encore 1 → livraison offerte". Free delivery and the pack price
 * both come with the third poster; where the Settings differ, the words follow.
 * `on`: the offer is reached; `keep`: what one more costs then ("Keep adding: ...").
 */
export function shipBar(items, settings) {
  const t = cartTier(items, settings);
  const W = T.cart.bar;
  const on = t.kind === 'best';
  const done = on || t.need === 0 || t.kind === 'gift' || t.kind === 'iris';
  return {
    ...t, on,
    msg: on ? (t.freeNow ? W.appliedFree : W.applied) : done ? (t.freeNow ? W.free : W.best) : fill(t.free3 ? W.left : W.leftPrice, { n: String(t.need) }),
    keep: on ? fill(W.keep, { a4: money(t.next.a4, lang), a3: money(t.next.a3, lang) }) : '',
    pct: done ? 100 : Math.round((t.posters / PACK_N) * 100),
  };
}

/** The "-10 % from 5 posters" line of the sums: what it takes off, or a quiet dash until it is reached. */
export function paintDiscount(root, r, settings) {
  const row = root.querySelector('[data-row="discount"]');
  const from = Number(settings.discount_from) || 0;
  const pct = Number(settings.discount_percent) || 0;
  row.hidden = !(from > 0 && pct > 0 && r.posterCount > 0);
  const on = r.discount > 0;
  row.className = on ? 'is-off' : 'is-later';
  row.querySelector('[data-discount-label]').textContent = fill(T.cart.offFrom, { pct: String(pct), n: String(from) });
  row.querySelector('[data-sum="discount"]').textContent = on ? `−${money(r.discount, lang)}` : '—';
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
  const more = bar.querySelector('[data-tb-more]');
  const W = T.cart.tiers;

  function paintBar(items, t) {
    bar.hidden = (t.posters === 0 && t.iris === 0) || (t.kind === 'gift' && !t.freeNow);
    if (bar.hidden) return;
    const b = shipBar(items, state.settings);
    bar.querySelector('[data-tb-n]').textContent = t.posters ? plural(T.cart.bar.n, t.posters, lang) : '';
    bar.querySelector('[data-tb-state]').textContent = b.msg;
    bar.querySelector('[data-tb-fill]').style.transform = `scaleX(${b.pct / 100})`;
    // What the next poster brings, in dirhams ("Add 1 poster for only 80 DH more...").
    const msg = bar.querySelector('[data-tb-msg]');
    msg.innerHTML = tierText(t);
    msg.hidden = t.kind === 'iris' || t.kind === 'gift';
    more.hidden = t.posters === 0;
    bar.dataset.kind = t.kind;
  }

  function paintSet(items, t) {
    if (!set) return;
    const picks = t.posters >= 1 && t.kind !== 'gift' ? setPicks(items, state.products) : [];
    set.hidden = picks.length < 2;
    if (set.hidden) return;
    const on = t.kind === 'best';
    set.querySelector('[data-cs-t]').textContent = on ? T.cart.bar.more : W.setTitle;
    set.querySelector('[data-cs-lead]').innerHTML = fill(esc(on ? W.setLeadMore : t.free3 || t.freeNow ? W.setLead : W.setLeadNoFree), { each: strong(money(t.each3, lang)) });
    const size = t.size;
    const price = money(unitPrice(size, t.posters + 1, state.settings), lang);
    const row = set.querySelector('[data-cs-row]');
    const want = picks.map((p) => p.id).join(',');
    if (row.dataset.ids !== want || row.dataset.size !== size) {
      row.dataset.ids = want;
      row.dataset.size = size;
      row.innerHTML = picks.map((p) => {
        const name = p.name?.en || p.name?.fr || p.id;
        const land = p.orient === 'landscape' ? ' fr--land' : '';
        return `<li class="cs__it">
          <span class="pcs"><span class="fr fr--${size}${land}"><img src="${esc(imgAt(p.image, 320))}" alt="" width="150" height="196" loading="lazy" decoding="async" /></span></span>
          <span class="pcn cs__name"${lang === 'ar' && !/[\u0600-\u06ff]/.test(name) ? ' lang="en" dir="ltr"' : ''}>${esc(name)}</span>
          <button type="button" class="cs__add" data-cs-add="${esc(p.id)}" aria-label="${esc(fill(W.setAddA, { name, size: size.toUpperCase() }))}">+ ${esc(W.setAdd)} <span class="cs__sz">${size.toUpperCase()}</span></button>
        </li>`;
      }).join('');
    }
    row.querySelectorAll('[data-cs-add]').forEach((b) => { b.disabled = !storeOpen(); b.title = price; });
  }

  // "Add another poster": an ad page keeps the visitor (its window with every design, or its
  // own list), the catalogue is right behind the cart; from anywhere else the link goes there.
  more.addEventListener('click', (e) => {
    const list = document.querySelector('[data-lp-pick], [data-quick-list]');
    const window_ = document.body.hasAttribute('data-landing') && document.querySelector('[data-lpp]');
    if (!window_ && !list) return;
    e.preventDefault();
    closeAround(more).then(() => {
      if (window_) document.dispatchEvent(new CustomEvent('lp:browse'));
      else if (list.getBoundingClientRect().bottom < 0 || list.getBoundingClientRect().top > innerHeight) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  function render() {
    const items = cart.read();
    const t = cartTier(items, state.settings);
    paintBar(items, t);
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
