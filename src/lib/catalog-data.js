// The catalog baked into the build (src/data/catalog.json, refreshed by
// scripts/catalog.mjs), shared by every page that renders posters as static
// HTML. No DOM: safe at build time and in the browser.
//
// CONTRACT (used by the store pages and the ad landing pages; keep these
// exports and shapes stable):
//   normalizeProducts(list) -> [{ id, name:{en,fr,ar}, category, image, position, featured, orient }]
//   bakedCatalog()          -> { fetchedAt, settings, products } (products normalized, active only)
//   posterUrl(p, w)         -> URL of poster p at width w (320 | 640 | 1080)
//   posterSources(p)        -> { avif, webp, fallback } srcset strings, or null if not processed
// Also: SETTINGS (the baked settings, for prices in the HTML) and
//   posterRescue(url)       -> Google's copy for a /p/ picture that failed to load
import RAW from '../data/catalog.json';
import { DEFAULT_PRODUCTS, DEFAULT_SETTINGS } from '../data/defaults.js';
import { toOrient } from './frames.js';
import { templatePrices } from './gift.js';
import { posterFiles, googleUrl } from './posters.js';

// Written by scripts/posters.mjs and not committed. Without it (a fresh copy,
// `astro dev`), every picture comes from Google at 640 px.
const MANIFEST = Object.values(import.meta.glob('../data/posters.json', { eager: true, import: 'default' }))[0] ?? {};
const files = posterFiles(MANIFEST);

const yes = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
const BUILT_IN_ART = new Set(DEFAULT_PRODUCTS.map((p) => p.id));

/** Products from the sheet: active only, with an image, sorted by position. */
export function normalizeProducts(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && p.id && p.active !== false && String(p.active).toUpperCase() !== 'FALSE')
    .filter((p) => p.image || BUILT_IN_ART.has(String(p.id)))
    .map((p) => ({
      id: String(p.id),
      name: typeof p.name === 'object' ? p.name : { fr: p.name, en: p.name, ar: p.name },
      category: p.category || '',
      // The sheet's links ask Google for 1600 px; nothing on the site needs that.
      // (Orders and print files use the sheet's own link, not this one.)
      image: p.image ? googleUrl(p.image) : `/art/${p.id}.webp`,
      position: Number(p.position) || 999,
      featured: yes(p.featured),
      orient: toOrient(p.orientation),
    }))
    .sort((a, b) => a.position - b.position);
}

const TEMPLATES = Array.isArray(RAW.templates) ? RAW.templates : [];
export const SETTINGS = { ...DEFAULT_SETTINGS, ...(RAW.settings || {}), template_prices: templatePrices(TEMPLATES) };

let products = null;
export function bakedCatalog() {
  products ??= normalizeProducts(RAW.products);
  return { fetchedAt: RAW.fetchedAt || '', settings: { ...SETTINGS }, products, templates: TEMPLATES };
}

/** Home favourites: the posters ticked in the sheet's Featured column, or the first n. */
export function favourites(list, n = 8) {
  const picked = list.filter((p) => p.featured);
  return (picked.length ? picked : list).slice(0, n);
}

/** One address for a poster (a product or its image link) at about width w. */
export const posterUrl = (p, w = 640) => files.url(p, w);

/** Responsive AVIF/WebP sources, or null when the picture was not processed. */
export const posterSources = (p) => files.sources(p);

export const posterRescue = (url) => files.rescue(url);
