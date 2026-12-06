// Where a customer came from, for the sheet's "Source" column.
// First touch wins for 30 days; a later visit with new UTM tags replaces it.
const KEY = 'postry-src';
const TTL = 30 * 24 * 3600 * 1000;
const PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid', 'gclid'];

export function captureSource() {
  try {
    const q = new URLSearchParams(location.search);
    const found = Object.fromEntries(PARAMS.filter((k) => q.get(k)).map((k) => [k, q.get(k).slice(0, 120)]));
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    const fresh = saved && Date.now() - saved.at < TTL;
    if (Object.keys(found).length === 0 && fresh) return; // keep the first touch
    let ref = '';
    try {
      const r = document.referrer ? new URL(document.referrer).hostname : '';
      ref = r && r !== location.hostname ? r : '';
    } catch {}
    localStorage.setItem(KEY, JSON.stringify({ ...found, ref, landing: location.pathname, at: Date.now() }));
  } catch {}
}

/** The saved source object (may be empty). */
export function getSource() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') ?? {}; } catch { return {}; }
}

/** Short human label: "facebook / cpc / spring-sale", "instagram.com", "direct". */
export function sourceLabel(s = getSource()) {
  if (s.utm_source) return [s.utm_source, s.utm_medium, s.utm_campaign].filter(Boolean).join(' / ');
  if (s.fbclid) return 'facebook (fbclid)';
  if (s.ttclid) return 'tiktok (ttclid)';
  if (s.gclid) return 'google (gclid)';
  return s.ref || 'direct';
}
