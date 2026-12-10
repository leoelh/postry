// The ready packs and pack themes, filled from the catalog. Build time only
// (Astro pages): kept out of lib/lp.js, which the browser loads.
import { postersFor } from './lp.js';
import { PACKS, THEMES } from '../data/lp-posters.js';

/** Packs by key, each with its posters. One its group cannot fill is left out. */
export const readyPacks = (keys, products) => keys
  .map((k) => ({ k, ...PACKS[k] }))
  .map((x) => ({ ...x, pool: x.group ? postersFor(x.group, products, 14) : [] }))
  .filter((x) => x.pool.length >= x.n - x.own);

/** Themes a pack can start from: at least 3 posters each. */
export const packThemes = (products) => THEMES
  .map((k) => ({ k, ids: postersFor(k, products, 12).map((p) => p.id) }))
  .filter((x) => x.ids.length >= 3);
