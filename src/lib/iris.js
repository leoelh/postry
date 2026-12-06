// Iris composition: where each eye sits in the A5 artwork, how a photo is
// cropped into its circle, and a small rendered thumbnail for the cart.
// The art box is 100 wide by 141.42 high (A-series ratio); circles use those units.

export const ART_W = 100;
export const ART_H = 141.42;
export const MAX_EYES = 6;

/** Rows for "side by side": 3 -> [2,1], 4 -> [2,2], 5 -> [3,2], 6 -> [3,3]. */
const ROWS = { 1: [1], 2: [2], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 3] };

/**
 * @param {number} n eyes
 * @param {'merge'|'side'} layout
 * @param {boolean} hasText leave room for names/date under the eyes
 * @returns {{x:number,y:number,r:number}[]}
 */
export function layoutEyes(n, layout = 'merge', hasText = false) {
  const cy = hasText ? 64 : ART_H / 2;
  if (n <= 1) return [{ x: 50, y: cy, r: 34 }];
  if (layout === 'merge') {
    if (n === 2) return [{ x: 37, y: cy, r: 26 }, { x: 63, y: cy, r: 26 }];
    // A ring of overlapping eyes around the centre.
    const R = n <= 4 ? 15 : 18;
    const r = n <= 4 ? 21 : 18;
    return Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return { x: 50 + R * Math.cos(a), y: cy + R * Math.sin(a), r };
    });
  }
  const rows = ROWS[Math.min(n, MAX_EYES)];
  const perRow = Math.max(...rows);
  const r = perRow === 3 ? 13.5 : 19;
  const gap = perRow === 3 ? 4 : 6;
  const step = 2 * r + gap;
  const top = cy - ((rows.length - 1) * step) / 2;
  const out = [];
  rows.forEach((count, row) => {
    const left = 50 - ((count - 1) * step) / 2;
    for (let i = 0; i < count; i++) out.push({ x: left + i * step, y: top + row * step, r });
  });
  return out;
}

/** Y position (art units) of the names/date line. */
export const textY = (n, layout) => {
  const eyes = layoutEyes(n, layout, true);
  return Math.min(ART_H - 14, Math.max(...eyes.map((e) => e.y + e.r)) + 14);
};

/**
 * Crop of a photo inside a circle. `x`,`y` = point of the photo (0..1) at the
 * circle's centre; `z` = zoom over "just covers the circle" (>= 1).
 */
export const clampCrop = ({ x, y, z }, w, h) => {
  const min = Math.min(w, h);
  const wp = (w / min) * z; // photo width in circle diameters
  const hp = (h / min) * z;
  const cx = Math.min(1 - 0.5 / wp, Math.max(0.5 / wp, x));
  const cy = Math.min(1 - 0.5 / hp, Math.max(0.5 / hp, y));
  return { x: cx, y: cy, z };
};

/** CSS (in % of the circle) that places the photo for a crop. */
export function cropCss(crop, w, h) {
  const { x, y, z } = clampCrop(crop, w, h);
  const min = Math.min(w, h);
  const wp = (w / min) * z * 100;
  const hp = (h / min) * z * 100;
  return { width: `${wp}%`, height: `${hp}%`, left: `${50 - x * wp}%`, top: `${50 - y * hp}%` };
}

const loadImg = (src) =>
  new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });

/**
 * Render the composition to a JPEG data URL (cart thumbnail, ~360 px tall).
 * eyes: [{ src, w, h, crop }]
 */
export async function renderThumb({ eyes, layout, bg, names = '', date = '' }, height = 360) {
  const H = height;
  const W = Math.round((H * ART_W) / ART_H);
  const k = W / ART_W;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg === 'white' ? '#ffffff' : '#000000';
  ctx.fillRect(0, 0, W, H);
  const text = [names, date].filter(Boolean).join(' · ');
  const spots = layoutEyes(eyes.length, layout, Boolean(text));
  const blend = layout === 'merge' && eyes.length > 1 ? (bg === 'white' ? 'multiply' : 'screen') : 'source-over';
  const imgs = await Promise.all(eyes.map((e) => loadImg(e.src)));
  spots.forEach((s, i) => {
    const e = eyes[i];
    const { x, y, z } = clampCrop(e.crop, e.w, e.h);
    const d = 2 * s.r * k;
    const min = Math.min(e.w, e.h);
    const pw = (e.w / min) * z * d;
    const ph = (e.h / min) * z * d;
    ctx.save();
    ctx.globalCompositeOperation = blend;
    ctx.beginPath();
    ctx.arc(s.x * k, s.y * k, d / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(imgs[i], s.x * k - x * pw, s.y * k - y * ph, pw, ph);
    ctx.restore();
  });
  if (text) {
    ctx.fillStyle = bg === 'white' ? '#2c2a26' : '#d9d2c5';
    ctx.font = `${Math.round(3.2 * k)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text.toUpperCase(), W / 2, textY(eyes.length, layout) * k);
  }
  return c.toDataURL('image/jpeg', 0.85);
}
