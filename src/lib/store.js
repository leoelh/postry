// Browser-side shop data: settings, products and the current language's strings.
// The catalog built into the site (src/data/catalog.json) is there at once
// (state.ready). The live Google Sheet is asked in the background (a saved copy
// under a minute old is used as it is), and state.live says its answer is in. If something changed (a
// poster switched off, a new price), "store:update" fires and the page follows.
// state.failed only matters when there is no built-in catalog at all.
import { apiUrl } from './api.js';
import { amount, money, fill } from './format.js';
import { keepCatalog } from './cart.js';
import { frameCm } from './frames.js';
import { bakedCatalog, normalizeProducts, posterUrl, posterSources } from './catalog-data.js';
import { packOffer, tierRows } from './tiers.js';
import { mergeTemplates, templatePrices } from './gift.js';
import { giftsFree, giftsShown } from './gift-open.js';
import { LIVE_KEY, readLive, validCatalog, sameCatalog } from './swr.js';

const el = document.getElementById('postry-data');
const DATA = el ? JSON.parse(el.textContent) : { lang: 'en', settings: {}, products: [], t: {}, links: {} };

export const lang = DATA.lang;
export const T = DATA.t;
export const links = DATA.links;
const baked = bakedCatalog();
/** The posters the HTML was built with. */
export const builtIn = baked.products;
export const state = {
  settings: { ...baked.settings, ...DATA.settings },
  products: baked.products,
  templates: baked.templates, // the Templates tab: the owner's choices for the photo gifts
  live: false,   // the sheet itself has answered (now, or less than 10 minutes ago)
  ready: baked.products.length > 0,
  failed: false, // no built-in catalog, and the sheet could not be reached
};

const yes = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
export const storeOpen = () => state.settings.store_open === undefined || yes(state.settings.store_open);
export const findProduct = (id) => state.products.find((p) => p.id === id);
/** The photo templates as the shop shows them (on, in the owner's order), from the built-in list. */
export const giftTemplates = (list) => mergeTemplates(list, state.templates);
/** A poster's picture at about a given width (our own file, or Google's copy); other images as they are. */
export const imgAt = (src, w) => posterUrl(src, w);

/** Put a poster into an <img>, and into the AVIF/WebP sources of its <picture> if it has one. */
/** Pictures rendered with PosterImage `later`: their addresses go in now. */
export function wakeImages(root) {
  root.querySelectorAll('[data-srcset]').forEach((el) => { el.srcset = el.dataset.srcset; delete el.dataset.srcset; });
  root.querySelectorAll('img[data-src]').forEach((el) => { el.src = el.dataset.src; delete el.dataset.src; });
}

export function paintPoster(img, p) {
  const s = posterSources(p);
  img.closest('picture')?.querySelectorAll('source').forEach((el) => {
    if (s) el.srcset = el.type === 'image/avif' ? s.avif : s.webp;
    else el.removeAttribute('srcset');
  });
  const src = s?.fallback ?? posterUrl(p, 640);
  if (img.getAttribute('src') !== src) img.src = src;
}

// On the ad landing pages, poster names and categories are always in English,
// whatever the page language (the owner's choice for every landing page).
const ENGLISH_NAMES = Boolean(DATA.catEn);
const CAT = ENGLISH_NAMES ? DATA.catEn : T.cat;
export const catLabel = (c) => (CAT && CAT[c]) || c;
/** A poster's display name from its { fr, en, ar } names ('' if none). */
// Poster names are always in English, in every language (owner's choice, 2026-12-08).
export const nameIn = (name) => name?.en || name?.fr || '';
export const productName = (p) => nameIn(p?.name) || p?.id || '';

/** Current prices from Settings in every <... data-price="a4_price_1"> under root. */
export function paintPrices(root = document) {
  root.querySelectorAll('[data-price]').forEach((n) => {
    const v = state.settings[n.dataset.price];
    const num = n.querySelector('.num');
    if (num && v !== undefined && v !== '') num.textContent = amount(v, lang);
  });
  // A pack's total ("3:a4"), computed with priceCart from the same Settings.
  root.querySelectorAll('[data-pack-total]').forEach((n) => {
    const [k, size] = n.dataset.packTotal.split(':');
    const num = n.querySelector('.num');
    if (num) num.textContent = amount(packOffer(Array.from({ length: Number(k) || 3 }, () => size || 'a4'), state.settings).total, lang);
  });
  // "Free delivery" next to a 3-pack only while Settings gives it.
  root.querySelectorAll('[data-if-free3]').forEach((n) => { n.hidden = !tierRows('a4', state.settings)[2].free; });
  root.querySelectorAll('[data-if-not-free3]').forEach((n) => { n.hidden = tierRows('a4', state.settings)[2].free; });
}

/** Refresh visible prices and links from the current settings. */
export function hydrate(root = document) {
  const s = state.settings;
  paintPrices(root);
  // Frame sizes in cm (Settings a4_frame_cm / a3_frame_cm): <span data-frame-cm="a4" data-orient="landscape">.
  root.querySelectorAll('[data-frame-cm]').forEach((n) => {
    n.textContent = frameCm(n.dataset.frameCm, n.dataset.orient, s);
  });
  root.querySelectorAll('[data-setting]').forEach((n) => { if (s[n.dataset.setting] !== undefined && s[n.dataset.setting] !== '') n.textContent = String(s[n.dataset.setting]); });
  paintClosed();
  paintGifts(root);
  if (s.whatsapp) root.querySelectorAll('[data-wa-link]').forEach((a) => (a.href = `https://wa.me/${s.whatsapp}${a.dataset.waText ? `?text=${encodeURIComponent(a.dataset.waText)}` : ''}`));
  root.querySelectorAll('[data-setting-href]').forEach((a) => {
    const v = s[a.dataset.settingHref];
    if (v) a.href = v;
  });
  // "Advance of 80 MAD to send after confirmation, the rest on delivery" (amount from Settings; hidden at 0).
  const adv = Number(s.advance_amount) || 0;
  root.querySelectorAll('[data-advance-note]').forEach((n) => {
    n.hidden = adv <= 0;
    const t = n.querySelector('[data-advance-text]') || n;
    if (adv > 0 && T?.cart?.advance) t.textContent = fill(T.cart.advance, { amount: money(adv, lang) });
  });
}

/** Links to the photo gifts: hidden until the owner opens them (Settings templates_open). */
function paintGifts(root = document) {
  const on = giftsShown(state.settings);
  root.querySelectorAll('[data-gift-link]').forEach((n) => { n.hidden = !on; });
  const free = on && giftsFree(state.settings);
  root.querySelectorAll('[data-gift-free]').forEach((n) => { n.hidden = !free; });
  root.querySelectorAll('[data-gift-paid]').forEach((n) => { n.hidden = free; });
}

const changed = () => document.dispatchEvent(new CustomEvent('store:update'));

/** The "shop is closed" strip under the header, on every page: shown while store_open is FALSE. */
function paintClosed() {
  const bar = document.querySelector('[data-closed-bar]');
  if (bar) bar.hidden = storeOpen();
  document.documentElement.classList.toggle('store-closed', !storeOpen());
}

/**
 * An add or an order refused because the shop is closed: says so where the
 * customer is looking (a short message at the top of the screen).
 */
export function nudgeClosed() {
  paintClosed();
  if (storeOpen()) return;
  let n = document.querySelector('[data-closed-toast]');
  if (!n) {
    n = document.createElement('p');
    n.className = 'closed-toast';
    n.setAttribute('role', 'status');
    n.dataset.closedToast = '';
    document.body.append(n);
  }
  n.textContent = T?.catalog?.closed || 'The shop is closed for now.';
  n.classList.remove('is-on');
  void n.offsetWidth; // restart the fade
  n.classList.add('is-on');
  clearTimeout(nudgeClosed.t);
  nudgeClosed.t = setTimeout(() => n.classList.remove('is-on'), 4000);
}

/** The server refused an order: the shop was closed meanwhile. The page follows at once. */
export function markClosed() {
  if (!storeOpen()) return;
  state.settings = { ...state.settings, store_open: 'FALSE' };
  try { localStorage.removeItem(LIVE_KEY); } catch {}
  hydrate();
  changed();
}

/** The sheet's answer (fresh, or less than 10 minutes old) becomes what the page shows. */
function apply(data) {
  const templates = Array.isArray(data.templates) ? data.templates : state.templates;
  const settings = { ...state.settings, ...(data.settings && typeof data.settings === 'object' ? data.settings : {}), template_prices: templatePrices(templates) };
  const products = normalizeProducts(data.products);
  const same = state.ready && sameCatalog(settings, state.settings) && sameCatalog(products, state.products) && sameCatalog(templates, state.templates);
  if (!same) Object.assign(state, { settings, products, templates });
  Object.assign(state, { live: true, ready: true, failed: false });
  // Posters switched off or deleted in the sheet leave the cart too. Only the
  // sheet's answer decides this: the built-in catalog may not know a new poster yet.
  keepCatalog(new Set(products.map((p) => p.id)), new Set(templates.filter((t) => t.active === false).map((t) => t.id)));
  if (!same) hydrate();
  changed();
}

/** Check the sheet in the background. The page already shows the built-in catalog. */
export async function loadLive({ force = false } = {}) {
  const url = apiUrl();
  if (!url) { state.failed = !state.ready; return changed(); }
  if (!force) {
    let text = null;
    try { text = localStorage.getItem(LIVE_KEY); } catch {}
    const saved = readLive(text);
    if (saved.data) apply(saved.data);
    if (!saved.refresh) return;
  }
  try {
    const res = await fetch(`${url}?action=catalog`, { redirect: 'follow' });
    const data = await res.json();
    if (!validCatalog(data)) throw new Error('catalog');
    try { localStorage.setItem(LIVE_KEY, JSON.stringify({ at: Date.now(), data })); } catch {}
    apply(data);
  } catch {
    state.failed = !state.ready;
    changed();
  }
}

/** Try again after a failed load (the "Retry" button). */
export function retryLive() {
  state.failed = false;
  changed();
  return loadLive({ force: true });
}

// The built-in settings may already say closed: the strip shows before the sheet answers.
if (typeof document !== 'undefined') { paintClosed(); paintGifts(); }
