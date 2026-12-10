// Which file shows a poster, at which size. Pure (no DOM, no JSON import), so
// the build scripts, the pages, the browser and the tests share one rule.
//
// The manifest (src/data/posters.json, written by scripts/posters.mjs) maps a
// Google Drive file id to the base name of its processed files in public/p/:
//   { "<driveId>": "<posterId>-<hash of the picture>" }
//   -> /p/<base>-320.avif, /p/<base>-320.webp, ... 640, 1080
// A new picture gives a new hash, so a new address: browsers never show an old
// one. A picture missing from the manifest comes from Google at 640 px.

export const WIDTHS = [320, 640, 1080];
export const FALLBACK_W = 640;

/** The Drive file id inside an lh3.googleusercontent.com/d/<id>=w… link ('' for anything else). */
export const driveIdOf = (src) => /googleusercontent\.com\/d\/([\w-]+)/.exec(String(src ?? ''))?.[1] ?? '';

/** Google's own copy of a picture, never wider than 1080 px; other links unchanged. */
export const googleUrl = (src, w = FALLBACK_W) =>
  (src && /googleusercontent\.com/.test(src) ? src.replace(/=w\d+$/, '') + `=w${Math.min(w, WIDTHS[2])}` : src);

/** The smallest processed width that is at least w. */
export const stepFor = (w) => WIDTHS.find((x) => x >= w) ?? WIDTHS[WIDTHS.length - 1];

/** Everything that depends on the manifest. */
export function posterFiles(manifest = {}) {
  const srcOf = (p) => (typeof p === 'string' ? p : p?.image) || '';
  const baseOf = (p) => {
    const id = driveIdOf(srcOf(p));
    return id && Object.hasOwn(manifest, id) ? manifest[id] : '';
  };
  return {
    /** One address for a poster at about width w. */
    url(p, w = FALLBACK_W) {
      const base = baseOf(p);
      // Not processed: Google's copy at 640 px at most, never the 1600 px one.
      return base ? `/p/${base}-${stepFor(w)}.webp` : googleUrl(srcOf(p), Math.min(w, FALLBACK_W));
    },
    /** { avif, webp, fallback } for a <picture>, or null when not processed. */
    sources(p) {
      const base = baseOf(p);
      if (!base) return null;
      const set = (ext) => WIDTHS.map((w) => `/p/${base}-${w}.${ext} ${w}w`).join(', ');
      return { avif: set('avif'), webp: set('webp'), fallback: `/p/${base}-${FALLBACK_W}.webp` };
    },
    /** Google's copy for a /p/ address that failed to load ('' if unknown). */
    rescue(url) {
      const base = /\/p\/(.+)-\d+\.(?:avif|webp)$/.exec(String(url ?? '').split(/[?#]/)[0])?.[1];
      const id = base && Object.keys(manifest).find((k) => manifest[k] === base);
      return id ? `https://lh3.googleusercontent.com/d/${id}=w${FALLBACK_W}` : '';
    },
  };
}
