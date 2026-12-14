// "Show what we have, then check": the rules for the live catalog copy kept in
// localStorage. Pure, so the tests can cover them.

export const LIVE_KEY = 'postry-live-v2';
export const LIVE_TTL = 10 * 60 * 1000; // 10 minutes
// A copy older than this is still shown at once, and the sheet is asked again in
// the background: a price or "store open" changed in the admin shows within a minute.
export const LIVE_RECHECK = 60 * 1000;

/** A usable answer from the sheet: ok, with at least one poster that has an id. */
export const validCatalog = (d) =>
  Boolean(d && typeof d === 'object' && d.ok !== false && Array.isArray(d.products) && d.products.some((p) => p && p.id));

/** Saved less than 10 minutes ago (and not in the future, if the clock was changed). */
export const isFresh = (at, now = Date.now(), ttl = LIVE_TTL) => Number.isFinite(at) && now - at >= 0 && now - at < ttl;

/**
 * What to do when a page opens, from the saved text.
 *   copy under 1 minute   -> { data, refresh: false }  use it, no request
 *   copy under 10 minutes -> { data, refresh: true }   use it, and ask the sheet in the background
 *   old, missing, damaged -> { data: null, refresh: true }  show the catalog
 *     built into the page (newer than an old copy: it is rebuilt every
 *     30 minutes) and ask the sheet in the background
 */
export function readLive(text, now = Date.now()) {
  try {
    const saved = JSON.parse(text || 'null');
    if (saved && isFresh(saved.at, now) && validCatalog(saved.data)) return { data: saved.data, refresh: !isFresh(saved.at, now, LIVE_RECHECK) };
  } catch {}
  return { data: null, refresh: true };
}

/** Same settings and same posters: nothing on the page needs to change. */
export const sameCatalog = (a, b) => JSON.stringify(a) === JSON.stringify(b);
