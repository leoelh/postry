// Browser-side shop data: settings, products and the current language's strings.
// The page embeds build-time settings (#postry-data) but no products: the
// product list comes only from the live Google Sheet (active rows, by position).
// Until it arrives state.ready is false and pages show a loading state; if it
// cannot be loaded state.failed is true. Every change fires "store:update".
import { apiUrl } from './api.js';
import { amount, money, fill } from './format.js';
import { keepCatalog } from './cart.js';
import { DEFAULT_PRODUCTS } from '../data/defaults.js';
import { toOrient, frameCm } from './frames.js';

const el = document.getElementById('postry-data');
const DATA = el ? JSON.parse(el.textContent) : { lang: 'en', settings: {}, products: [], t: {}, links: {} };

export const lang = DATA.lang;
export const T = DATA.t;
export const links = DATA.links;
export const state = {
  settings: DATA.settings,
  products: [],
  live: false,
  ready: false,  // products have arrived from the sheet
  failed: false, // the sheet could not be reached
};

const yes = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
export const storeOpen = () => state.settings.store_open === undefined || yes(state.settings.store_open);
export const findProduct = (id) => state.products.find((p) => p.id === id);
/** A Drive picture at a given width (the sheet's links come at 1600 px); other images as they are. */
export const imgAt = (src, w) => (src && /googleusercontent\.com/.test(src) ? src.replace(/=w\d+$/, `=w${w}`) : src);

// On the ad landing pages, poster names and categories are always in English,
// whatever the page language (the owner's choice for every landing page).
const ENGLISH_NAMES = Boolean(DATA.catEn);
const CAT = ENGLISH_NAMES ? DATA.catEn : T.cat;
export const catLabel = (c) => (CAT && CAT[c]) || c;
/** A poster's display name from its { fr, en, ar } names ('' if none). */
// Poster names are always in English, in every language (owner's choice, 2026-12-08).
export const nameIn = (name) => name?.en || name?.fr || '';
export const productName = (p) => nameIn(p?.name) || p?.id || '';

// The starter posters have image files in /public/art, used when their sheet row
// has no image link; any other product is left out until it has one.
const BUILT_IN_ART = new Set(DEFAULT_PRODUCTS.map((p) => p.id));

/** Products from the sheet: active only, with an image, sorted. */
function normalizeProducts(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && p.id && p.active !== false && String(p.active).toUpperCase() !== 'FALSE')
    .filter((p) => p.image || BUILT_IN_ART.has(String(p.id)))
    .map((p) => ({
      id: String(p.id),
      name: typeof p.name === 'object' ? p.name : { fr: p.name, en: p.name, ar: p.name },
      category: p.category || '',
      image: p.image || `/art/${p.id}.webp`,
      position: Number(p.position) || 999,
      featured: yes(p.featured), // ticked in the sheet's Featured column
      orient: toOrient(p.orientation), // the sheet's Orientation column (Vertical by default)
    }))
    .sort((a, b) => a.position - b.position);
}

/** Refresh visible prices and links from the current settings. */
export function hydrate(root = document) {
  const s = state.settings;
  root.querySelectorAll('[data-price]').forEach((n) => {
    const v = s[n.dataset.price];
    const num = n.querySelector('.num');
    if (num && v !== undefined && v !== '') num.textContent = amount(v, lang);
  });
  // Frame sizes in cm (Settings a4_frame_cm / a3_frame_cm): <span data-frame-cm="a4" data-orient="landscape">.
  root.querySelectorAll('[data-frame-cm]').forEach((n) => {
    n.textContent = frameCm(n.dataset.frameCm, n.dataset.orient, s);
  });
  if (s.whatsapp) root.querySelectorAll('[data-wa-link]').forEach((a) => (a.href = `https://wa.me/${s.whatsapp}`));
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

const CACHE_KEY = 'postry-live';
// Same as the Apps Script's own catalog cache, so a product switched off in the
// sheet disappears within about two minutes at most.
const CACHE_MS = 60 * 1000;

const changed = () => document.dispatchEvent(new CustomEvent('store:update'));

function apply(data) {
  if (data.settings && typeof data.settings === 'object') state.settings = { ...state.settings, ...data.settings };
  state.products = normalizeProducts(data.products);
  state.live = true;
  state.ready = true;
  state.failed = false;
  // Posters switched off or deleted in the sheet leave the cart too.
  keepCatalog(new Set(state.products.map((p) => p.id)));
  hydrate();
  changed();
}

/** Load the live catalog (shared by the tab's pages for a minute). */
export async function loadLive() {
  const url = apiUrl();
  if (!url) { state.failed = true; return changed(); }
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
    if (cached && Date.now() - cached.at < CACHE_MS) return apply(cached.data);
  } catch {}
  try {
    const res = await fetch(`${url}?action=catalog`, { redirect: 'follow' });
    const data = await res.json();
    if (!data || data.ok === false || !Array.isArray(data.products)) throw new Error('catalog');
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data })); } catch {}
    apply(data);
  } catch {
    state.failed = true;
    changed();
  }
}

/** Try again after a failed load (the "Retry" button). */
export function retryLive() {
  state.failed = false;
  changed();
  return loadLive();
}
