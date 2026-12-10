// Where a customer came from, for the sheet's "Source" column.
// First touch wins for 30 days; a later visit with new UTM tags replaces it.
// The ad landing pages (/lp/*, /ar/lp-*) also record their name, headline
// version and collection (lp, v, c): always those of the last one visited.
const KEY = 'postry-src';
const TTL = 30 * 24 * 3600 * 1000;
const PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid', 'gclid'];
const LABEL_MAX = 120; // Code.gs cuts the label here (sourceText_)

/** The record to save, or null to leave the saved one alone. Pure. */
export function nextSource(saved, { search = '', ref = '', landing = '/', lp = null, now = Date.now() } = {}) {
  const q = new URLSearchParams(search);
  const found = Object.fromEntries(PARAMS.filter((k) => q.get(k)).map((k) => [k, q.get(k).slice(0, 120)]));
  const fresh = saved && now - saved.at < TTL;
  if (Object.keys(found).length === 0 && fresh) {
    if (!lp) return null; // keep the first touch
    const { lp: _l, v: _v, c: _c, ...first } = saved;
    return { ...first, ...lp };
  }
  return { ...found, ref, landing, at: now, ...(lp ?? {}) };
}

export function captureSource() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    let ref = '';
    try {
      const r = document.referrer ? new URL(document.referrer).hostname : '';
      ref = r && r !== location.hostname ? r : '';
    } catch {}
    const next = nextSource(saved, { search: location.search, ref, landing: location.pathname, lp: window.postryLp ?? null });
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
}

/** The saved source object (may be empty). */
export function getSource() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') ?? {}; } catch { return {}; }
}

/**
 * Short human label: "facebook / cpc / spring-sale", "instagram.com", "direct".
 * From an ad landing page: "facebook / spring-sale | lp=fan | v=a | c=football".
 * A long campaign name is cut so that lp and v always reach the sheet; the
 * admin groups orders by what comes before the first "|".
 */
export function sourceLabel(s = getSource()) {
  const base = s.utm_source ? [s.utm_source, s.utm_medium, s.utm_campaign].filter(Boolean).join(' / ')
    : s.fbclid ? 'facebook (fbclid)'
    : s.ttclid ? 'tiktok (ttclid)'
    : s.gclid ? 'google (gclid)'
    : s.ref || 'direct';
  const tail = s.lp ? ['lp', 'v', 'c'].filter((k) => s[k]).map((k) => ` | ${k}=${s[k]}`).join('') : '';
  return base.slice(0, LABEL_MAX - tail.length) + tail;
}
