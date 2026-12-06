// Browser-side shop data: settings, products and the current language's strings.
// The page embeds build-time defaults (#postry-data); when CONFIG.APPS_SCRIPT_URL
// is set, the live Google Sheet replaces them and every [data-price] refreshes.
import { apiUrl } from './api.js';
import { amount } from './format.js';
import { DEFAULT_PRODUCTS } from '../data/defaults.js';

const el = document.getElementById('postry-data');
const DATA = el ? JSON.parse(el.textContent) : { lang: 'fr', settings: {}, products: [], t: {}, links: {} };

export const lang = DATA.lang;
export const T = DATA.t;
export const links = DATA.links;
export const state = {
  settings: DATA.settings,
  products: normalizeProducts(DATA.products),
  live: false,
};

const yes = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
export const storeOpen = () => state.settings.store_open === undefined || yes(state.settings.store_open);
export const findProduct = (id) => state.products.find((p) => p.id === id);
export const catLabel = (c) => (T.cat && T.cat[c]) || c;

// The starter posters ship with their images in /public/art; any other product
// needs an image link in the sheet, and is left out until it has one.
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
  if (s.whatsapp) root.querySelectorAll('[data-wa-link]').forEach((a) => (a.href = `https://wa.me/${s.whatsapp}`));
  root.querySelectorAll('[data-setting-href]').forEach((a) => {
    const v = s[a.dataset.settingHref];
    if (v) a.href = v;
  });
}

const CACHE_KEY = 'postry-live';
const CACHE_MS = 5 * 60 * 1000;

function apply(data) {
  if (data.settings && typeof data.settings === 'object') state.settings = { ...state.settings, ...data.settings };
  // A sheet list with nothing showable (e.g. old rows mid-update) keeps the built-in posters.
  const live = normalizeProducts(data.products);
  if (live.length) state.products = live;
  state.live = true;
  hydrate();
  document.dispatchEvent(new CustomEvent('store:update'));
}

/** Load the live catalog once per page (cached for 5 minutes per tab). */
export async function loadLive() {
  const url = apiUrl();
  if (!url) return;
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
    if (cached && Date.now() - cached.at < CACHE_MS) return apply(cached.data);
  } catch {}
  try {
    const res = await fetch(`${url}?action=catalog`, { redirect: 'follow' });
    const data = await res.json();
    if (!data || data.ok === false) return;
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data })); } catch {}
    apply(data);
  } catch {
    // Offline or script not deployed yet: keep the built-in defaults.
  }
}
