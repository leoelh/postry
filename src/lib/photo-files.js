// What the shop needs to know about a customer's photo before it is printed:
// is it an iPhone HEIC file, how big is it, is it sharp enough for its size.
// No page and no canvas here: tested in tests/photo-files.test.mjs.

/** The paper inside each frame, in cm, upright. */
const PAPER = { a4: [21, 29.7], a3: [29.7, 42] };
const LOW = 120; // dots per inch: under this a print looks soft from close up
const TINY = 70; // under this it looks blurred from anywhere
const MARGIN = 0.85; // with a white margin the picture itself is smaller, so sharper

const HEIC = /^image\/hei[cf]/i;
export const isHeic = (file) => HEIC.test(file?.type ?? '') || /\.hei[cf]$/i.test(file?.name ?? '');

/**
 * What the file picker asks for. An iPhone turns its HEIC photos into JPEG when
 * the page does not ask for HEIC; the others hand them over as they are.
 */
export const acceptFor = (ua, touch = 0) =>
  /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && touch > 1)
    ? 'image/jpeg,image/png,image/webp'
    : 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';

/**
 * Width and height written in a HEIC file, for browsers that can't open it:
 * the largest "ispe" (image size) box, turned when "irot" says so.
 * null when there is none.
 */
export function heicSize(bytes) {
  const at = (word, from) => {
    const c = [...word].map((x) => x.charCodeAt(0));
    for (let i = from; i < bytes.length - 3; i++) if (bytes[i] === c[0] && bytes[i + 1] === c[1] && bytes[i + 2] === c[2] && bytes[i + 3] === c[3]) return i;
    return -1;
  };
  const u32 = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  let best = null;
  for (let i = at('ispe', 0); i >= 0 && i + 16 <= bytes.length; i = at('ispe', i + 4)) {
    const width = u32(i + 8);
    const height = u32(i + 12);
    if (width && height && width < 60000 && height < 60000 && (!best || width * height > best.width * best.height)) best = { width, height };
  }
  if (!best) return null;
  const r = at('irot', 0);
  return r >= 0 && bytes[r + 4] % 2 ? { width: best.height, height: best.width } : best;
}

const paperOf = (size, orient) => {
  const [a, b] = PAPER[size === 'a3' ? 'a3' : 'a4'];
  return orient === 'landscape' ? [b, a] : [a, b];
};

/**
 * 'ok' | 'low' | 'tiny' for a photo in its frame: its dots per inch once it
 * fills the paper (or shows whole). 'ok' when its size is not known.
 */
export function printQuality({ width, height, size, orient, fit, mat }) {
  if (!width || !height) return 'ok';
  const [w, h] = paperOf(size, orient);
  const perCm = fit === 'contain' ? Math.max(width / w, height / h) : Math.min(width / w, height / h);
  const dpi = (perCm * 2.54) / (mat ? MARGIN : 1);
  return dpi < TINY ? 'tiny' : dpi < LOW ? 'low' : 'ok';
}

/** The part of the photo that is cut off when it fills the frame, 0 to 1. */
export function cropped({ width, height, size, orient }) {
  if (!width || !height) return 0;
  const [w, h] = paperOf(size, orient);
  const a = width / height;
  const b = w / h;
  return 1 - Math.min(a / b, b / a);
}
