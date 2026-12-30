// The fully editable photo gift ("Make it yours"): the customer chooses how many
// photos, the layout, the shape of the photos, the background, the texts and the
// decorations. The other designs are drawings with holes; this one is only this
// file. No DOM, no canvas: the editor, the print and the tests share it.
//
// project.free:
//   { n, layout, shape, bg,
//     texts: [{ id, text, font, ink, size, x, y, rot, tag? }],   tag: a strip of the background's colour behind it
//     deco:  [{ id, kind, ink, size, x, y, rot }] }
// x, y: the middle of the thing on the page. Sizes and places are in page units:
// 1 = 1 pt on an A4. The layout is made from n, layout and shape alone, so the
// phone, the admin and the print file always agree.
// A photo behind everything is project.photos[0]: a photo like the others, in
// BEHIND, with `show`, how strongly it is seen over the background's colour.

export const PAGE = [595.28, 841.89];
const [W, H] = PAGE;
export const MAX_PHOTOS = 12;
export const MAX_TEXTS = 8;
export const MAX_DECO = 12;
export const TEXT_CHARS = 120;
export const TEXT_LINES = 6;
export const FREE_FONTS = ['title', 'handwritten', 'elegant', 'simple'];
export const TEXT_SIZE = [12, 120]; // 12 pt on an A4: still easy to read in its frame
export const DECO_SIZE = [16, 260];
export const SHAPES = ['straight', 'round', 'arch', 'polaroid', 'torn'];
export const BACKGROUNDS = ['#FAF5EA', '#FFFFFF', '#E9DCC5', '#C9D3C2', '#F3D9D6', '#17392F', '#6B1D2A', '#191817'];
export const INKS = ['#1F3A2E', '#2E231C', '#7A1C2B', '#1F3557', '#A07C45', '#C8434A', '#D98E95', '#FAF5EA'];
const [DARK, LIGHT] = [INKS[0], INKS[7]];

/** The photo behind everything: its place is the whole page. */
export const BEHIND = { n: 0, m: [1, 0, 0, 1, 0, 0], box: [0, 0, W, H], bw: false };
export const SHOW = [0.1, 1, 0.35]; // from, to, at first
/** Strong enough to be judged like a photo (sharpness), and to get in the way of a text. */
export const isStrong = (photo) => (photo?.show ?? 0) >= 0.6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const f1 = (v) => Number(v.toFixed(2));

// ---------------------------------------------------------------- a new one

const EXAMPLES = {
  title: { fr: 'Notre histoire', en: 'Our story', ar: 'حكايتنا' },
  message: { fr: 'Merci pour chaque instant.', en: 'Thank you for every moment.', ar: 'شكرا على كل لحظة.' },
  bottom: { fr: 'Pour toujours', en: 'Always and forever', ar: 'ديما' },
};
const example = (k, lang) => EXAMPLES[k][lang] ?? EXAMPLES[k].en;
const ALL_EXAMPLES = new Set(Object.values(EXAMPLES).flatMap((x) => Object.values(x)));
/** How many texts still say what the design came with. */
export const examplesLeft = (free) => free.texts.filter((t) => ALL_EXAMPLES.has(t.text)).length;

export const newFree = (lang = 'en') => ({
  n: 4, layout: 'grid', shape: 'straight', bg: BACKGROUNDS[0],
  texts: [
    { id: 't1', text: example('title', lang), font: 'title', ink: DARK, size: 56, x: W / 2, y: 88, rot: 0 },
    { id: 't2', text: example('message', lang), font: 'handwritten', ink: DARK, size: 27, x: W / 2, y: 752, rot: 0 },
    { id: 't3', text: example('bottom', lang), font: 'simple', ink: INKS[4], size: 15, x: W / 2, y: 796, rot: 0 },
  ],
  deco: [],
});

/** An id not used yet: t4, d1… */
export function freeId(list, letter) {
  for (let i = 1; ; i++) if (!list.some((x) => x.id === letter + i)) return letter + i;
}

/** A saved one made safe to open: unknown layouts, colours or kinds are replaced, numbers kept in bounds. */
export function readFree(raw, cleanText) {
  const base = newFree();
  if (!raw || typeof raw !== 'object') return base;
  const one = (list, v, d) => (list.includes(v) ? v : d);
  const n = clamp(Math.round(num(raw.n, base.n)), 1, MAX_PHOTOS);
  const read = (list, letter, max, [lo, hi], more) => {
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      if (!t || typeof t !== 'object' || out.length >= max) continue;
      const rest = more(t);
      if (!rest) continue;
      const id = typeof t.id === 'string' && /^[td]\d{1,3}$/.test(t.id) && t.id[0] === letter && !out.some((x) => x.id === t.id) ? t.id : freeId(out, letter);
      out.push({ id, ...rest, ink: one(INKS, t.ink, DARK), size: clamp(num(t.size, lo * 2), lo, hi), x: clamp(num(t.x, W / 2), 0, W), y: clamp(num(t.y, H / 2), 0, H), rot: turn(num(t.rot, 0)) });
    }
    return out;
  };
  return {
    n, layout: one(layoutsFor(n), raw.layout, 'grid'), shape: one(SHAPES, raw.shape, 'straight'), bg: one(BACKGROUNDS, raw.bg, base.bg),
    texts: read(raw.texts, 't', MAX_TEXTS, TEXT_SIZE, (t) => {
      const text = typeof t.text === 'string' ? cleanText(t.text) : '';
      return { text, font: one(FREE_FONTS, t.font, 'simple'), ...(t.tag === true ? { tag: true } : {}) };
    }),
    deco: read(raw.deco, 'd', MAX_DECO, DECO_SIZE, (d) => (Object.hasOwn(DECO, d.kind) ? { kind: d.kind } : null)),
  };
}

/** Degrees between -180 and 180. */
export const turn = (deg) => { const r = ((deg % 360) + 540) % 360 - 180; return Math.abs(r) < 0.05 ? 0 : f1(r); };

// ---------------------------------------------------------------- layouts

const GAP = 14;
const AREA = [40, 146, W - 80, 560];         // between the title and the message
const FULL = [30, 30, W - 60, H - 60];       // the whole page, but not under the frame's edge
const ROWS = { 1: [1], 2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3], 10: [3, 4, 3], 11: [4, 3, 4], 12: [4, 4, 4] };
const FULL_ROWS = { 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 1, 2], 6: [2, 2, 2], 7: [2, 3, 2], 8: [2, 2, 2, 2], 9: [3, 3, 3], 10: [2, 3, 2, 3], 11: [3, 3, 2, 3], 12: [3, 3, 3, 3] };
const TILT = [-5, 4, -3, 6, 3, -6, 5, -4, 2, -5, 6, -3];
const [THIN, WIDE] = [0.72, 1.45]; // the shapes a phone photo fills without losing a face

export const LAYOUTS = ['grid', 'hero', 'columns', 'tilt', 'full'];
export const layoutsFor = (n) => (n === 1 ? ['grid', 'tilt', 'full'] : LAYOUTS);

/** Rows of cells in a box. `cap`: no cell longer or thinner than a photo likes; what is left goes around them. */
function rows(counts, [x, y, w, h], gap, cap = true) {
  const rh = (h - gap * (counts.length - 1)) / counts.length;
  const made = counts.map((c) => {
    let cw = (w - gap * (c - 1)) / c;
    let ch = rh;
    if (cap && cw / ch < THIN) ch = cw / THIN;
    if (cap && cw / ch > WIDE) cw = ch * WIDE;
    return { c, cw, ch };
  });
  let top = y + (h - made.reduce((s, r) => s + r.ch, 0) - gap * (made.length - 1)) / 2;
  const out = [];
  for (const { c, cw, ch } of made) {
    const left = x + (w - c * cw - gap * (c - 1)) / 2;
    for (let i = 0; i < c; i++) out.push([left + i * (cw + gap), top, cw, ch, 0]);
    top += ch + gap;
  }
  return out;
}

function hero(n) {
  const [x, y, w, h] = AREA;
  if (n <= 4) { // the big one, the others beside it
    const bw = w * 0.61;
    const bh = bw / THIN;
    const top = y + (h - bh) / 2;
    return [[x, top, bw, bh, 0], ...rows(Array(n - 1).fill(1), [x + bw + GAP, top, w - bw - GAP, bh], GAP)];
  }
  const m = n - 1; // the big one, the others in one or two rows under it
  const counts = m <= 5 ? [m] : [Math.ceil(m / 2), Math.floor(m / 2)];
  const cw = (w - GAP * (counts[0] - 1)) / counts[0];
  const small = Math.min(cw / 0.78, (230 - GAP * (counts.length - 1)) / counts.length);
  const under = small * counts.length + GAP * counts.length;
  return [[x, y, w, h - under, 0], ...rows(counts, [x, y + h - under + GAP, w, under - GAP], GAP)];
}

function columns(n) {
  const [x, y, w, h] = AREA;
  const c = n <= 4 ? 2 : 3;
  const cw = (w - GAP * (c - 1)) / c;
  const out = [];
  for (let i = 0; i < c; i++) {
    const m = Math.floor(n / c) + (i >= c - (n % c) ? 1 : 0);
    const weights = Array.from({ length: m }, (_, k) => ((k + i) % 2 ? 1 : 1.35));
    const unit = (h - GAP * (m - 1)) / weights.reduce((a, b) => a + b, 0);
    const heights = weights.map((v) => Math.min(v * unit, cw / 0.62));
    const spare = h - heights.reduce((a, b) => a + b, 0) - GAP * (m - 1);
    let top = y + spare * (i % 2 ? 0.75 : 0.25);
    for (const ch of heights) { out.push([x + i * (cw + GAP), top, cw, ch, 0]); top += ch + GAP; }
  }
  return out;
}

/** The places of n photos: [x, y, w, h, degrees], in reading order. */
export function cells(layout, n) {
  if (layout === 'hero') return hero(n);
  if (layout === 'columns') return columns(n);
  if (layout === 'full') return rows(FULL_ROWS[n], FULL, 10, false);
  if (layout === 'tilt') {
    return rows(ROWS[n], [AREA[0] + 14, AREA[1] + 14, AREA[2] - 28, AREA[3] - 28], 6)
      .map(([x, y, w, h], i) => [x + (i % 2 ? 4 : -4), y + (i % 3 === 1 ? -9 : 7), w, h, TILT[i] * (n > 6 ? 0.8 : 1)]);
  }
  return rows(ROWS[n], AREA, GAP);
}

// ---------------------------------------------------------------- the shapes of the photos

const rect = (x, y, w, h) => `M${f1(x)} ${f1(y)}H${f1(x + w)}V${f1(y + h)}H${f1(x)}Z`;
/** The same numbers every time for the same seed. */
function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * The edge of a sheet torn by hand: long waves, a tear that wanders, a few
 * bites. `inset`: how far inside the box it runs; `loose`: how much more one
 * side may be torn away than another.
 */
function torn(w, h, inset, amp, seed, loose = 0) {
  const roll = dice(seed);
  const step = Math.max(1.6, Math.min(w, h) / 80);
  const inner = [0, 1, 2, 3].map(() => inset + roll() * loose); // top, right, bottom, left
  const [T, R, B, L] = inner;
  const points = [];
  const side = (from, to, nx, ny) => { // nx, ny: towards the middle of the photo
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const len = Math.hypot(dx, dy);
    const [n1, p1, n2, p2] = [1 + roll() * 1.6, roll() * 6.28, 3 + roll() * 3, roll() * 6.28];
    let drift = 0;
    let bite = 0;
    for (let at = 0; at < len; at += step * (0.45 + roll() * 1.1)) {
      const t = at / len;
      drift = drift * 0.86 + (roll() - 0.5) * 0.62;
      bite = roll() < 0.035 ? 0.9 + roll() * 0.7 : bite * 0.72;
      const calm = Math.min(1, t * 9, (1 - t) * 9 + 0.15); // towards the corners it comes back to its line
      const d = amp * calm * (0.42 * Math.sin(t * n1 * 6.28 + p1) + 0.26 * Math.sin(t * n2 * 6.28 + p2) + drift * 0.8 + bite);
      points.push([from[0] + dx * t + nx * d, from[1] + dy * t + ny * d]);
    }
  };
  const [x0, y0, x1, y1] = [-w / 2 + L, -h / 2 + T, w / 2 - R, h / 2 - B];
  side([x0, y0], [x1, y0], 0, 1);
  side([x1, y0], [x1, y1], -1, 0);
  side([x1, y1], [x0, y1], 0, -1);
  side([x0, y1], [x0, y0], 1, 0);
  // Never outside its box, whatever the dice say.
  return `M${points.map(([x, y]) => `${f1(clamp(x, -w / 2, w / 2))} ${f1(clamp(y, -h / 2, h / 2))}`).join('L')}Z`;
}

/** One photo's place: its box and matrix like the other designs' slots, what cuts it (clip) and the paper under it. */
function slotOf([x, y, w, h, deg], n, shape) {
  const r = (deg * Math.PI) / 180;
  const m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), x + w / 2, y + h / 2];
  const s = Math.min(w, h);
  const box = [-w / 2, -h / 2, w, h];
  const slot = { n, m, box, bw: false };
  if (shape === 'polaroid') {
    const [edge, foot] = [s * 0.055, s * 0.17];
    slot.box = [-w / 2 + edge, -h / 2 + edge, w - 2 * edge, h - edge - foot];
    return { ...slot, clip: rect(...slot.box), paper: rect(...box) };
  }
  if (shape === 'torn') {
    const amp = clamp(s * 0.022, 2.4, 6);
    return { ...slot, clip: torn(w, h, amp * 2.9, amp * 0.95, n * 7919 + 17, amp * 1.7), paper: torn(w, h, amp * 0.9, amp * 0.8, n * 104729 + 5) };
  }
  if (shape === 'round') {
    const c = s * 0.1;
    const [l, t] = [-w / 2, -h / 2];
    const a = `A${f1(c)} ${f1(c)} 0 0 1`;
    return { ...slot, clip: `M${f1(l + c)} ${f1(t)}H${f1(l + w - c)}${a} ${f1(l + w)} ${f1(t + c)}V${f1(t + h - c)}${a} ${f1(l + w - c)} ${f1(t + h)}H${f1(l + c)}${a} ${f1(l)} ${f1(t + h - c)}V${f1(t + c)}${a} ${f1(l + c)} ${f1(t)}Z` };
  }
  if (shape === 'arch') {
    const ry = Math.min(w / 2, h * 0.45);
    return { ...slot, clip: `M${f1(-w / 2)} ${f1(h / 2)}V${f1(-h / 2 + ry)}A${f1(w / 2)} ${f1(ry)} 0 0 1 ${f1(w / 2)} ${f1(-h / 2 + ry)}V${f1(h / 2)}Z` };
  }
  return { ...slot, clip: rect(...box) };
}

/** One photo in this shape, 80 × 100 around 0,0: the button that offers it. */
export const sampleShape = (shape) => slotOf([-40, -50, 80, 100, 0], 3, shape);

/** Every photo's place, numbered 1 to n. A layout that n does not have: the grid. */
export function freeSlots({ n, layout, shape }) {
  return cells(layoutsFor(n).includes(layout) ? layout : 'grid', n).map((c, i) => slotOf(c, i + 1, shape));
}

// ---------------------------------------------------------------- decorations

const ringOf = (n, r1, r2, off = -90) => `M${Array.from({ length: n * 2 }, (_, i) => {
  const a = ((off + (i * 180) / n) * Math.PI) / 180;
  const r = i % 2 ? r2 : r1;
  return `${f1(Math.cos(a) * r)} ${f1(Math.sin(a) * r)}`;
}).join('L')}Z`;
const HEART = 'M0 42C-46 8-50-10-50-20C-50-36-38-45-26-45C-14-45-5-38 0-28C5-38 14-45 26-45C38-45 50-36 50-20C50-10 46 8 0 42Z';
const petals = Array.from({ length: 6 }, (_, i) => {
  const a = (i * Math.PI) / 3;
  const p = (x, y) => `${f1(x * Math.cos(a) - y * Math.sin(a))} ${f1(x * Math.sin(a) + y * Math.cos(a))}`;
  return `M${p(0, -7)}C${p(-24, -22)} ${p(-17, -50)} ${p(0, -49)}C${p(17, -50)} ${p(24, -22)} ${p(0, -7)}Z`;
}).join('');
const leafAt = (x, y, deg, l) => {
  const a = (deg * Math.PI) / 180;
  const p = (u, v) => `${f1(x + u * Math.cos(a) - v * Math.sin(a))} ${f1(y + u * Math.sin(a) + v * Math.cos(a))}`;
  return `M${p(0, 0)}C${p(l * 0.25, -l * 0.27)} ${p(l * 0.75, -l * 0.27)} ${p(l, 0)}C${p(l * 0.75, l * 0.27)} ${p(l * 0.25, l * 0.27)} ${p(0, 0)}Z`;
};
const zig = (x, dir) => Array.from({ length: 7 }, (_, i) => `${x + (i % 2 ? 3.5 * dir : 0)} ${f1(dir > 0 ? -13 + (i * 26) / 6 : 13 - (i * 26) / 6)}`).join('L');

/** Drawn 100 wide around 0,0. Each part: { d, fill | line, alpha }; no fill = the ink the customer chose. */
export const DECO = {
  heart: [{ d: HEART }],
  heartline: [{ d: HEART, line: 6 }],
  star: [{ d: ringOf(5, 50, 21) }],
  sparkle: [{ d: 'M0-50C4-12 12-4 50 0C12 4 4 12 0 50C-4 12-12 4-50 0C-12-4-4-12 0-50Z' }],
  flower: [{ d: petals }, { d: 'M0-11A11 11 0 1 1 0 11A11 11 0 1 1 0-11Z', fill: '#E8C36A' }],
  sprig: [
    { d: 'M0 50C-2 20 0-10 6-36', line: 2.4 },
    { d: [[0, 34, -28, 26], [0, 34, 208, 26], [-0.6, 14, -32, 25], [-0.6, 14, 212, 25], [0.6, -6, -36, 22], [0.6, -6, 212, 22], [3, -22, -38, 17], [3, -22, 210, 17], [6, -34, -74, 17]].map((l) => leafAt(...l)).join('') },
  ],
  bow: [
    { d: 'M-4 2C-14 18-24 32-34 44L-20 42L-14 50C-6 36 0 20 4 6Z' }, { d: 'M4 2C14 18 24 32 34 44L20 42L14 50C6 36 0 20-4 6Z' },
    { d: 'M0-6C-14-30-50-40-50-14C-50 14-14 14 0 2C14 14 50 14 50-14C50-40 14-30 0-6Z' }, { d: 'M-8-11H8V5H-8Z', fill: '#00000033' },
  ],
  tape: [{ d: `M${zig(-50, 1).split('L').reverse().join('L')}L${zig(50, -1).split('L').reverse().join('L')}Z`, alpha: 0.55 }],
};
export const DECO_KINDS = Object.keys(DECO);
/** Height of a decoration for a width of 1. */
export const decoRatio = (kind) => (kind === 'tape' ? 0.26 : 1);

// ---------------------------------------------------------------- colours

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Contrast of two colours, 1 to 21. */
export function contrast(a, b) {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** The ink that reads best on this background. */
export const inkOn = (bg) => (contrast(DARK, bg) > contrast(LIGHT, bg) ? DARK : LIGHT);

/** Another background: the texts and decorations that could not be seen on it change colour. */
export function withBackground(free, bg) {
  const fix = (t) => (contrast(t.ink, bg) < 3.2 ? { ...t, ink: inkOn(bg) } : t);
  return { ...free, bg, texts: free.texts.map(fix), deco: free.deco.map(fix) };
}

/** Another layout: with photos all over the page the texts get a strip behind them, and lose it with the others. */
export function withLayout(free, layout) {
  const was = free.layout === 'full';
  const now = layout === 'full';
  if (was === now) return { ...free, layout };
  return { ...free, layout, texts: free.texts.map(({ tag, ...t }) => (now ? { ...t, tag: true } : t)) };
}

// ---------------------------------------------------------------- moving things

const EDGE = 17; // 6 mm: what the frame may cover, and a little air
/** Keeps a text or a decoration on the page. half: [half width, half height] before its turn; a text stays whole, a decoration may run off. */
export function onPage(item, [hw, hh], whole) {
  const r = (item.rot * Math.PI) / 180;
  const bx = whole ? Math.abs(hw * Math.cos(r)) + Math.abs(hh * Math.sin(r)) + EDGE : 0;
  const by = whole ? Math.abs(hw * Math.sin(r)) + Math.abs(hh * Math.cos(r)) + EDGE : 0;
  const keep = (v, b, size) => f1(b * 2 >= size ? size / 2 : clamp(v, b, size - b));
  return { ...item, x: keep(item.x, bx, W), y: keep(item.y, by, H) };
}
